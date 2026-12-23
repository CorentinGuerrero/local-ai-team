import type { ActionInput, InboxEntry, IssueDraft, IssueRef, Project, Run, Services, Task } from '../core/types.js';
import { errorMessage } from '../core/errors.js';
import { hasDev } from '../core/project-modules.js';
import { verifyMergedCriterion } from './containers.js';
import { deliveryBlocked, isMerged } from './delivery.js';
import { ensureLabel, issueIntake, issueNumber, labelIssue, proposalLabel, publishIssue, publishWithIntake, pullOutcome, readIssue, remoteGithub, takeoverLabel } from './github.js';

export function createObjectives({ getState, startTask, commit, belongs, now, required, scopedRepos, activeTask, drainQueue, nextQueueOrder, addJournal, journalEntry, testDir }: Pick<Services, 'getState' | 'startTask' | 'commit' | 'belongs' | 'now' | 'required' | 'scopedRepos' | 'activeTask' | 'drainQueue' | 'nextQueueOrder' | 'addJournal' | 'journalEntry' | 'testDir'>) {
  function dispatchObjective(project: Project, run: Run, editedPlan: string | undefined, answer: string, remember: boolean, manual = false, details: { reason?: string, alternatives?: string, author?: string } = {}) {
    const goal = run.objective;
    if (goal.canceledAt) throw new Error('Cet objectif est annulé.');
    if (goal.task) return goal.task;
    if (goal.completedAt) throw new Error('Cet objectif est terminé.');
    if (run.status !== 'done') throw new Error('Le plan doit être prêt.');
    const plan = required(editedPlan ?? goal.plan, 'Le plan', 6000);
    const decision = goal.question ? required(answer, 'Ta décision', 1200) : '';
    const reason = String(details.reason ?? '').trim();
    const alternatives = String(details.alternatives ?? '').trim();
    if (reason.length > 1200 || alternatives.length > 1200) {
      throw new Error('La raison et les alternatives sont limitées à 1 200 caractères chacune.');
    }
    const decisionDetails = {
      author: String(details.author ?? '').trim().slice(0, 120) || 'Utilisateur local',
      reason, alternatives,
    };
    return startTask(project, { kind: 'code', title: run.title, instructions: run.instructions,
      developer: goal.developer, reviewer: goal.reviewer, ['repo:' + goal.repo]: 'on', autoFix: 'on' },
      null, null, null, { id: run.id, plan, decision, decisionDetails, remember, manual });
  }
  async function sendIssue(project: Project, proposal: InboxEntry, input: ActionInput) {
    if (proposal.confidential) throw new Error('Ce constat de sécurité reste confidentiel.');
    if (project.sample || proposal.status !== 'accepted' || input.approved !== 'on') throw new Error('Retiens la proposition et confirme la création de l’issue.');
    if (['sending', 'done'].includes(proposal.issue?.state)) throw new Error('Une création est en cours ou a déjà été publiée.');
    const repo = belongs(getState().repos, input.repo, project.id);
    if (!repo?.path) throw new Error('Sélectionne un dépôt GitHub associé au projet.');
    const text = required(input.text, 'La description', 16000);
    const title = required(input.title, 'Le titre');
    const pending = { ...(proposal.issue || { repo: repo.id, title, text, date: now() }) };
    if (pending.repo !== repo.id || pending.title !== title || pending.text !== text) throw new Error('La reprise doit utiliser le dépôt et le texte déjà validés.');
    const update = (changes: Record<string, any>) => commit(next => { belongs(next.inbox, proposal.id, project.id)!.issue = { ...pending, ...changes }; });
    update({ state: 'sending' });
    try {
      const origin = await remoteGithub(repo);
      if (pending.origin && pending.origin !== origin) throw new Error('Le remote GitHub du dépôt a changé depuis la première validation.');
      pending.origin = origin;
      update({ state: 'sending' });
      // Resuming after a label failure only redoes the label: the issue already exists and its URL is kept.
      if (!pending.url) {
        const intake = input.intake ?? (input.takeover === 'on' ? 'on' : undefined);
        const available = issueIntake(project, repo.id);
        const label = intake === 'on' && available?.label ? takeoverLabel(project, repo.id) : null;
        pending.url = available && !available.label
          ? await publishWithIntake(project, repo.id, proposal, pending, intake)
          : await publishIssue(proposal, pending);
        pending.label = label;
        pending.intake = Boolean(label || (intake === 'on' && available && !available.label));
      }
      // A resumed label is only applied if the current configuration still grants it.
      if (pending.label && (takeoverLabel(getState().projects?.find(item => item.id === project.id) ?? project, repo.id) !== pending.label ||
        issueIntake(getState().projects?.find(item => item.id === project.id) ?? project, repo.id)?.label !== pending.label)) {
        pending.skipped = 'Label « ' + pending.label + ' » non appliqué : la prise en charge automatique a changé depuis la publication.';
        pending.label = null;
        pending.intake = false;
      }
      update({ state: 'sending', url: pending.url, label: pending.label, skipped: pending.skipped });
      if (pending.label) {
        try {
          await labelIssue(origin, issueNumber(pending.url, origin), pending.label);
        } catch (error) {
          throw new Error('Issue créée (' + pending.url + ') mais le label « ' + pending.label + ' » n’a pas pu être appliqué : ' + errorMessage(error));
        }
      }
      update({ state: 'done', url: pending.url });
      journalEntry(project.id, { kind: 'issue', title: 'Issue créée depuis « ' + proposal.title + ' »' + (pending.skipped ? ' — ' + pending.skipped : ''), links: [pending.url] });
    } catch (error) {
      update({ state: pending.url ? 'labelFailed' : 'failed' });
      throw error;
    }
  }
  function taskFromIssue(project: Project, input: ActionInput, issue: IssueRef & { title: string }, automatic: Record<string, any> | null = null) {
    if (project.sample) throw new Error('Associe un vrai dépôt GitHub au projet.');
    const repo = belongs(getState().repos, input.repo, project.id);
    if (!repo?.path) throw new Error('Sélectionne un dépôt GitHub associé.');
    if (getState().tasks.some(task => task.project === project.id && task.issue?.origin.toLowerCase() === issue.origin.toLowerCase() &&
      task.issue.number === issue.number && (activeTask(task) || task.publication?.state === 'done'))) {
      throw new Error('Cette issue a déjà une mission active ou une PR publiée.');
    }
    return startTask(project, {
      ...input, kind: 'code', title: '#' + issue.number + ' · ' + issue.title,
      ['repo:' + repo.id]: 'on',
    }, null, { origin: issue.origin, number: issue.number }, automatic);
  }
  const launchingDrafts = new Set<string>();
  async function launchDraft(project: Project, proposal: InboxEntry, draft: IssueDraft) {
    if (proposal.confidential) throw new Error('Ce constat de sécurité reste confidentiel.');
    if (draft.task) return draft.task;
    if (launchingDrafts.has(draft.id) || draft.state === 'sending') throw new Error('Ce lancement est déjà en cours.');
    const repo = belongs(getState().repos, draft.repo, project.id);
    if (!repo?.path || project.sample) throw new Error('Le dépôt GitHub n’est plus associé au projet.');
    const config = project.autonomy;
    const automated = ['draft', 'merge'].includes(config?.mode!) && config!.repos.includes(repo.id);
    if (automated && config!.paused) throw new Error('Le workflow GitHub du projet est en pause.');
    const team = getState().agents.filter(agent => agent.project === project.id && scopedRepos(project, agent).some(item => item.id === repo.id));
    const developer = team.find(agent => agent.id === config?.developer) || team.find(agent => /dévelop|develop/i.test(agent.role!)) || team[0];
    const reviewers = team.filter(agent => agent.id !== developer?.id);
    const reviewer = reviewers.find(agent => agent.id === config?.reviewer) || reviewers.find(agent => /lead|qa|revue/i.test(agent.role!)) || reviewers[0];
    if (!developer || !reviewer || (automated && (developer.id !== config!.developer || reviewer.id !== config!.reviewer))) {
      throw new Error('Configure un développeur et un relecteur ayant accès à ce dépôt.');
    }
    const draftRef = { id: proposal.id, draft: draft.id };
    const update = (changes: Record<string, any>) => commit(next => Object.assign(belongs(next.inbox, proposal.id, project.id)!.issueDrafts!.find(item => item.id === draft.id)!, changes));
    const devEnabled = () => getState().projects.some(item => item.id === project.id && hasDev(item));
    launchingDrafts.add(draft.id);
    try {
      if ((await remoteGithub(repo)).toLowerCase() !== draft.origin!.toLowerCase()) throw new Error('Le remote GitHub du dépôt a changé.');
      if (!devEnabled()) throw new Error('Le module Dev est désactivé.');
      let url = draft.url;
      if (!url) {
        update({ state: 'sending', error: null });
        await ensureLabel(draft.origin!, proposalLabel, 'Proposition retenue dans Local AI Team.');
        url = await publishIssue(draft, draft, [proposalLabel]);
        update({ state: 'done', status: 'accepted', url });
      }
      const parsed = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/issues\/([1-9]\d*)$/.exec(url!);
      if (!parsed || parsed[1].toLowerCase() !== draft.origin!.toLowerCase()) throw new Error('L’URL de l’issue ne correspond pas au dépôt.');
      const number = Number(parsed[2]);
      const issue = await readIssue(draft.origin!, number);
      if (issue.state !== 'open') throw new Error('L’issue GitHub est fermée.');
      if (!devEnabled()) throw new Error('Le module Dev est désactivé.');
      if (automated && !issue.labels.includes(config!.label)) await labelIssue(draft.origin!, number, config!.label);
      if (automated) {
        const latest = getState().projects.find(item => item.id === project.id)?.autonomy;
        if (latest?.id !== config!.id || latest.paused) throw new Error('Le workflow a changé. Relance la proposition après vérification.');
      }
      const existing = getState().tasks.find(task => task.project === project.id &&
        task.issue?.origin.toLowerCase() === draft.origin!.toLowerCase() && task.issue.number === number);
      if (existing) {
        update({ task: existing.id, status: 'accepted', error: null });
        return existing.id;
      }
      return startTask(project, { kind: 'code', title: '#' + number + ' · ' + issue.title, developer: developer.id, reviewer: reviewer.id,
        ['repo:' + repo.id]: 'on', autoFix: 'on' }, null, { origin: draft.origin!, number },
      automated ? { mode: config!.mode, label: config!.label, policy: config!.id, stage: 'started', detail: 'Lancée depuis la proposition.' } : null,
      null, draftRef);
    } catch (error) {
      const current = belongs(getState().inbox, proposal.id, project.id)!.issueDrafts!.find(item => item.id === draft.id)!;
      update({ state: current.url ? 'done' : 'failed', error: errorMessage(error).slice(0, 300) });
      throw error;
    } finally {
      launchingDrafts.delete(draft.id);
    }
  }
  const outcomePolls = new Set<string>();
  const criterionChecks = new Set<string>();
  function recordObjectiveResult(run: Run, task: Task, result: string, verification: string) {
    commit(next => {
      const current = belongs(next.runs, run.id, run.project)!;
      const goal = current.objective;
      (goal.deliveries ||= []).push({ task: task.id, plan: goal.plan, verification, result, date: now() });
      goal.verification = verification;
      if (result === 'met') goal.completedAt = now();
      else {
        if (result === 'closed') belongs(next.tasks, task.id, run.project)!.replacedAt = now();
        Object.assign(goal, { task: null, plan: '', question: '', answer: '', criterionCheck: null, cycleStartedAt: now() });
        Object.assign(current, { status: 'queued', order: nextQueueOrder(next) });
      }
      addJournal(next, run.project, { kind: 'decision', title: current.title,
        detail: (result === 'met' ? 'Critère atteint. ' : 'Nouvelle livraison demandée. ') + verification });
    });
    drainQueue();
  }
  async function checkObjective(run: Run, task: Task) {
    criterionChecks.add(run.id);
    try {
      const patch = task.patches![0];
      const repo = belongs(getState().repos, patch.id, run.project);
      const config = repo?.test;
      const sha = task.outcomes[patch.id].sha;

      const check: import('../core/types.js').TestResult = config?.mode ? await verifyMergedCriterion(patch.origin!, sha, { ...config, command: run.objective.criterionCommand }, testDir)
        .catch(error => ({ state: 'failed', note: error.message })) :
        { state: 'skipped', note: 'Configure le mode de test du dépôt pour exécuter la commande du critère.' };
      const current = belongs(getState().runs, run.id, run.project);
      if (current?.objective?.task !== task.id || current.objective.completedAt || current.objective.canceledAt) return;
      if (check.state === 'passed') {
        recordObjectiveResult(current, task, 'met', 'Commande de vérification réussie sur ' + sha.slice(0, 12) +
          (check.output?.trim() ? '\n' + check.output.trim().slice(-1200) : ''));
      } else {
        commit(next => { belongs(next.runs, run.id, run.project)!.objective.criterionCheck = {
          task: task.id, note: check.note || 'La commande de vérification a échoué.', output: check.output?.slice(-2000),
        }; });
        if (check.state === 'failed') journalEntry(run.project, { kind: 'failure', repo: patch.id, attention: true, path: 'objectif/' + run.project + '/' + run.id,
          title: 'Vérification après fusion échouée · ' + run.title, detail: (check.note || check.output || '').slice(-600) });
      }
    } finally {
      criterionChecks.delete(run.id);
    }
  }
  async function refreshOutcomes(projectId: string, includeClosed = false) {
    if (outcomePolls.has(projectId)) return;
    outcomePolls.add(projectId);
    try {
      const tasks = getState().tasks.filter(task => task.project === projectId && task.kind === 'code' && task.publication?.state === 'done');
      const due = tasks.flatMap(task => (task.patches || []).filter(patch => task.publication.links[patch.id] &&
        task.outcomes?.[patch.id]?.state !== 'merged' && (includeClosed || task.outcomes?.[patch.id]?.state !== 'closed'))
        .map(patch => ({ task, patch })))
        .sort((a, b) => (a.task.outcomes?.[a.patch.id]?.checkedAt || '').localeCompare(b.task.outcomes?.[b.patch.id]?.checkedAt || ''));
      for (const { task, patch } of due.slice(0, 5)) {
        const result = await pullOutcome(task.publication.links[patch.id], { includeReviews: true }).catch(() => null);
        commit(next => {
          const current = belongs(next.tasks, task.id, projectId);
          if (current) {
            if (!current.confidential && result?.state === 'closed' && current.outcomes?.[patch.id]?.state !== 'closed') {
              addJournal(next, projectId, { kind: 'failure', repo: patch.id, attention: true, path: 'mission/' + projectId + '/' + task.id, title: 'PR fermée sans fusion · ' + task.title,
                detail: 'reason' in result ? result.reason : undefined, links: [task.publication.links[patch.id]] });
            }
            if (!current.confidential && result?.humanReview && current.outcomes?.[patch.id]?.humanReviewId !== result.humanReview.id) {
              addJournal(next, projectId, { kind: 'review', repo: patch.id, title: 'Retour de revue GitHub · ' + task.title,
                detail: result.humanReview.text, links: [task.publication.links[patch.id]] });
            }
            const { humanReview, ...outcome } = result || {};
            (current.outcomes ||= {})[patch.id] = { ...current.outcomes?.[patch.id], ...outcome, checkedAt: now(),
              ...(humanReview ? { humanReviewId: humanReview.id } : {}) };
            current.blockedSince = deliveryBlocked(current) ? current.blockedSince || now() : null;
          }
        });
      }
      const objective = getState().runs.find(run => run.project === projectId && run.objective?.criterionCommand &&
        !run.objective.completedAt && !run.objective.canceledAt && !run.objective.criterionCheck && !criterionChecks.has(run.id) &&
        isMerged(belongs(getState().tasks, run.objective.task, projectId)));
      if (objective) void checkObjective(objective, belongs(getState().tasks, objective.objective.task, projectId)!)
        .catch(error => console.error(error.message));
    } finally {
      outcomePolls.delete(projectId);
    }
  }

  return { dispatchObjective, sendIssue, taskFromIssue, launchingDrafts, launchDraft, criterionChecks, recordObjectiveResult, checkObjective, refreshOutcomes };
}