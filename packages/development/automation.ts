import type { GithubIssue } from './github.js';
import type { ActionInput, Project, Services, Task } from '../core/types.js';
import { errorMessage } from '../core/errors.js';
import { hasDev } from '../core/project-modules.js';
import { dailyCallLimit } from '../core/usage.js';
import { randomUUID } from 'node:crypto';
import { isMerged, modifiesCI, sameAutomation, transitionAutomation } from './delivery.js';
import { correctionFeedback, eligibleIssues, matchesWorkflowIssue, mergeCheckedPull, proposalLabel, readIssue, remoteGithub } from './github.js';

export function createAutomation({ getState, commit, belongs, now, clean, scopedRepos, activeTask,
  issueVersion, sendTask, taskFromIssue, journalEntry, releaseRevisions, runCorrection, engineBlocked = () => false }: Pick<Services, 'getState' | 'commit' | 'belongs' | 'now' | 'clean' | 'scopedRepos' | 'activeTask' | 'issueVersion' | 'sendTask' | 'taskFromIssue' | 'journalEntry' | 'releaseRevisions' | 'runCorrection'> & Partial<Pick<Services, 'engineBlocked'>>) {
  const automationPolls = new Set<string>();
  function automationAllowed(task: Task, mode: string) {
    const current = belongs(getState().tasks, task.id, task.project)!;
    if (!sameAutomation(current, task) || current.comparison || isMerged(current)) return false;
    const project = getState().projects.find(item => item.id === task.project);
    const config = project?.autonomy;
    if (!config || config.paused || config.id !== task.automatic?.policy || !config.repos.includes(task.repos[0])) return false;
    if (mode === 'merge') return config.mode === 'merge' && task.automatic.mode === 'merge';
    return config.mode === 'draft' || config.mode === 'merge';
  }
  function updatePoll(project: Project, status: string, detail: string) {
    commit(next => {
      next.projects.find(item => item.id === project.id)!.poll = { status, detail, date: now() };
    });
  }
  function configureAutomation(project: Project, input: ActionInput) {
    const mode = input.mode;
    if (project.sample || !['manual', 'draft', 'merge'].includes(mode)) throw new Error('Configure un projet réel et sélectionne un niveau d’autonomie.');
    const configs = Object.keys(input).filter(key => key.startsWith('repo:') && input[key] === 'on').map(key => key.slice(5));
    const label = clean(input.label, 50) || 'local-ai-team-ready';
    if (!/^[\w.-]{1,50}$/.test(label)) throw new Error('Utilise un label GitHub sans espace ni virgule.');
    if (label.toLowerCase() === proposalLabel) throw new Error('Le label ' + proposalLabel + ' est réservé aux propositions des agents.');
    // A team of developers: the form sends developer:<id> checkboxes; an older client sends one developer.
    const chosen = Object.keys(input).filter(key => key.startsWith('developer:') && input[key] === 'on').map(key => key.slice(10));
    const developers = [...new Set(chosen.length ? chosen : [input.developer].filter(Boolean))]
      .map(id => belongs(getState().agents, id, project.id)).filter(Boolean);
    const reviewer = belongs(getState().agents, input.reviewer, project.id);
    const parallel = mode === 'merge' ? 1 : Number(input.parallel || 1);
    if (mode !== 'manual' && configs.some(id => belongs(getState().repos, id, project.id)?.local)) {
      throw new Error('Le workflow GitHub demande un dépôt sur GitHub : un dépôt local se pilote mission par mission.');
    }
    if (mode !== 'manual') {
      if (!developers.length || !reviewer || !configs.length) throw new Error('Sélectionne au moins un développeur, un relecteur et un dépôt.');
      // An agent that develops and reviews in the same workflow could wait on itself through another mission.
      if (developers.some(agent => agent!.id === reviewer.id)) throw new Error('Le relecteur ne peut pas être aussi développeur du workflow.');
      if (developers.length > 8) throw new Error('Sélectionne au plus huit développeurs.');
      if (!Number.isInteger(parallel) || parallel < 1 || parallel > 4) throw new Error('Choisis entre 1 et 4 missions en parallèle.');
      for (const developer of developers) {
        const allowed = scopedRepos(project, developer!).filter(repo => scopedRepos(project, reviewer).some(other => other.id === repo.id));
        if (configs.some(id => !allowed.some(repo => repo.id === id))) throw new Error(developer!.name + ' et le relecteur doivent pouvoir lire les dépôts sélectionnés.');
      }
    }
    if (mode === 'merge' && (input.confirmMerge !== 'on' || configs.some(id => !belongs(getState().repos, id, project.id)?.test?.checks?.length))) {
      throw new Error('Confirme le merge autonome et configure au moins un contrôle CI pour chaque dépôt sélectionné.');
    }
    const previous = project.autonomy;
    const budget = { dailyCalls: dailyCallLimit(input.dailyCalls, project.budget?.dailyCalls) };
    // Kept outside the policy: changing it must not invalidate work in progress.
    const maxCorrections = input.maxCorrections === undefined || input.maxCorrections === '' ? project.maxCorrections : Number(input.maxCorrections);
    if (maxCorrections !== undefined && (!Number.isInteger(maxCorrections) || maxCorrections < 0 || maxCorrections > 10)) {
      throw new Error('Choisis entre 0 et 10 allers-retours avant de demander une décision.');
    }
    // Work branch per repository: missions start from it and their proposal targets it, never the main branch unless chosen here.
    const branches: Record<string, string> = {};
    for (const [key, value] of Object.entries(input)) {
      if (!key.startsWith('branch:') || typeof value !== 'string' || !value.trim()) continue;
      const id = key.slice(7);
      const name = value.trim();
      if (!belongs(getState().repos, id, project.id)) continue;
      if (name.length > 100 || !/^[\w][\w./-]*$/.test(name) || /\.\.|\/\/|\.lock$|[./]$/.test(name)) throw new Error('Nom de branche de travail invalide : « ' + name.slice(0, 100) + ' ».');
      branches[id] = name;
    }
    const config = { mode, label, repos: configs, branches: Object.keys(branches).length ? branches : undefined, developer: developers[0]?.id, developers: developers.map(agent => agent!.id), parallel: mode === 'manual' ? 1 : parallel, reviewer: reviewer?.id,
      issueSource: (input.issueSource === 'unassigned' ? 'unassigned' : undefined) as 'unassigned' | undefined,
      ...(input.repairGithub === 'on' ? { repairGithub: true } : {}) };
    // Workflows saved before the developer team count as a team of one with one mission at a time.
    const before = previous && { ...previous, developers: previous.developers ?? [previous.developer].filter(Boolean), parallel: previous.parallel ?? 1 };
    const unchanged = before && Object.keys(config).every(key => JSON.stringify(before[key as keyof typeof before]) === JSON.stringify(config[key as keyof typeof config]));
    // A policy change invalidates in-flight authorization. Restarting an unchanged policy preserves it.
    commit(next => {
      const current = next.projects.find(item => item.id === project.id)!;
      current.budget = budget;
      if (maxCorrections !== undefined) current.maxCorrections = maxCorrections;
      current.autonomy = { ...config, paused: previous?.paused || false, ...(input.polish === 'on' ? { polish: true } : {}),
        id: unchanged && Boolean(previous.repairGithub) === Boolean(config.repairGithub) ? previous.id : randomUUID() };
    });
  }

  function updateAutomation(expected: Task, changes: Record<string, any>) {
    let updated;
    commit(next => {
      updated = transitionAutomation(belongs(next.tasks, expected.id, expected.project), expected, changes, now);
    });
    return updated;
  }

  async function processAutomation(project: Project, task: Task) {
    const patch = task.patches?.[0];
    const auto = task.automatic;
    const mode = auto.mode;
    if (!patch || task.patches!.length !== 1 || task.status !== 'ready' || !automationAllowed(task, mode)) return;
    const update = (changes: Record<string, any>) => updateAutomation(task, changes);
    try {
      if (patch.files.some(modifiesCI)) {
        update({ stage: 'blocked', detail: 'Les changements de configuration CI passent en validation manuelle.' });
        return;
      }
      const repo = belongs(getState().repos, patch.id, project.id);
      if (!repo || (await remoteGithub(repo)).toLowerCase() !== patch.origin!.toLowerCase()) throw new Error('Le dépôt GitHub associé a changé.');
      const currentRepo = () => belongs(getState().repos, patch.id, project.id);
      const sameRepo = () => currentRepo()?.path === repo.path;
      const testsCurrent = () => {
        const testConfig = currentRepo()?.test;
        return !testConfig?.command || task.tests?.some(test => test.sha === patch.sha && test.state === 'passed' &&
          test.command === testConfig.command && (test.mode || 'container') === (testConfig.mode || 'container') &&
          (testConfig.mode === 'local' || test.image === testConfig.image));
      };
      if (!sameRepo() || !testsCurrent()) {
        update({ stage: 'blocked', detail: 'Relance la mission avec la configuration de tests actuelle.' });
        return;
      }
      const mayPublish = () => Boolean(automationAllowed(task, mode) && sameRepo() && testsCurrent());
      if (!['done', 'sending'].includes(task.publication?.state)) {
        const issue = await readIssue(task.issue.origin, task.issue.number);
        if (!matchesWorkflowIssue(issue, auto.label) || issueVersion(issue) !== task.issue.version) {
          update({ stage: 'blocked', detail: 'L’issue a été modifiée ou ne remplit plus les conditions de prise en charge.' });
          return;
        }
        const current = belongs(getState().tasks, task.id, project.id)!;
        if (!automationAllowed(task, mode) || current.publication?.state !== task.publication?.state || !sameRepo()) return;
        if (!testsCurrent()) {
          update({ stage: 'blocked', detail: 'Relance la mission avec la configuration de tests actuelle.' });
          return;
        }
        const text = task.publication?.text || [task.summary, 'Closes #' + task.issue.number, '### Revue Local AI Team', task.review!.comment].join('\n\n');
        await sendTask(project, current, { text, revision: current.candidate, approved: 'on' }, { mayWrite: mayPublish });
        if (!update({ stage: mode === 'merge' ? 'waiting' : 'draft', detail: mode === 'merge' ? 'PR ouverte, attente de la CI et des règles GitHub.' : 'PR publiée en brouillon.' })) return;
        task = belongs(getState().tasks, task.id, project.id)!;
      }
      if (task.publication?.state === 'done' && task.publication.draft !== false) {
        update({ stage: 'draft', detail: 'PR publiée en brouillon.' });
        return;
      }
      if (mode !== 'merge' || task.publication?.state !== 'done') return;
      const currentIssue = await readIssue(task.issue.origin, task.issue.number);
      if (!automationAllowed(task, mode) || !sameRepo()) return;
      if (!testsCurrent()) {
        update({ stage: 'blocked', detail: 'Relance la mission avec la configuration de tests actuelle.' });
        return;
      }
      const checks = currentRepo()?.test?.checks || [];
      if (!checks.length) {
        update({ stage: 'blocked', detail: 'La configuration CI du dépôt doit nommer les contrôles requis.' });
        return;
      }
      const eligible = matchesWorkflowIssue(currentIssue, auto.label) && issueVersion(currentIssue) === task.issue.version;
      const stillAllowed = () => mayPublish() && eligible &&
        JSON.stringify(currentRepo()?.test?.checks) === JSON.stringify(checks);
      const url = task.publication.links[patch.id];
      const pending = task.githubRepair?.result;
      if (pending) {
        const correctionAllowed = () => stillAllowed() && JSON.stringify(currentRepo()?.test) === pending.testConfig;
        if (!correctionAllowed()) {
          if (automationAllowed(task, mode)) update({ stage: 'blocked', detail: 'La configuration des tests ou l’issue a changé pendant la correction.' });
          return;
        }
        const access = await correctionFeedback(task, patch);
        if (!await access.push(pending.patch, correctionAllowed)) return;
        commit(next => {
          const current = belongs(next.tasks, task.id, task.project)!;
          if (!sameAutomation(current, task)) return;
          Object.assign(current, { patches: [pending.patch], tests: pending.tests, review: pending.review,
            candidate: randomUUID(), githubRepair: { attempted: true, originalSha: patch.sha, sha: pending.patch.sha } });
          current.automatic.detail = 'Correction publiée sur la même PR. Nouveaux contrôles attendus.';
        });
        releaseRevisions([pending.patch]);
        journalEntry(project.id, { kind: 'publication', repo: repo.id, title: 'Correction publiée sur la PR existante', links: [url] });
        return;
      }
      const merge = await mergeCheckedPull(task.publication.links[patch.id], patch, checks, stillAllowed);
      if (merge.repair && eligible && stillAllowed() && project.autonomy!.repairGithub && !task.githubRepair &&
          currentRepo()!.test?.mode === 'container' && currentRepo()!.test.image && currentRepo()!.test.command) {
        const access = await correctionFeedback(task, patch, merge.failedChecks);
        const feedback = await access.collect();
        if (!stillAllowed()) return;
        const testRepo = currentRepo()!;
        const result = await runCorrection(task, testRepo, access, feedback, () => {
          commit(next => { belongs(next.tasks, task.id, task.project)!.githubRepair = { attempted: true }; });
        });
        if (!result) return;
        const current = belongs(getState().tasks, task.id, task.project);
        if (!sameAutomation(current, task)) {
          releaseRevisions([result.patch]);
          return;
        }
        commit(next => { belongs(next.tasks, task.id, task.project)!.githubRepair = { attempted: true, result: { ...result, testConfig: JSON.stringify(testRepo.test) } }; });
        return;
      }
      const updated = update({ stage: merge.state === 'waiting' && !eligible ? 'blocked' : merge.state,
        detail: merge.state === 'merged' ? 'PR fusionnée par GitHub.' : eligible ? merge.reason : 'L’issue a été modifiée ou ne remplit plus les conditions de prise en charge.', mergeSha: merge.sha });
      if (updated && merge.state === 'merged') {
        journalEntry(project.id, { kind: 'merge', title: '« ' + task.title + ' » fusionnée par le workflow', links: [task.publication.links[patch.id]] });
      }
    } catch (error) {
      update({ stage: 'error', detail: errorMessage(error).slice(0, 500) });
      throw error;
    }
  }

  /**
   * The developer of the team who takes the next issue: free, with an engine under its quota, able to read
   * the repository, preferring an engine that no other mission of the project is using.
   */
  function availableDeveloper(project: Project, config: NonNullable<Project['autonomy']>, repoId?: string) {
    const state = getState();
    const active = state.tasks.filter(task => task.project === project.id && activeTask(task));
    const busy = new Set(active.flatMap(task => task.automatic ? [task.developer] : [task.developer, task.reviewer]));
    for (const run of state.runs) if (run.project === project.id && run.status === 'running') busy.add(run.agent);
    const engines = new Set(active.map(task => belongs(state.agents, task.developer, project.id)?.cli).filter(Boolean));
    const team = (config.developers ?? [config.developer]).map(id => belongs(state.agents, id, project.id))
      .filter(agent => agent && !busy.has(agent.id) && !engineBlocked(agent.cli) && (!repoId || scopedRepos(project, agent).some(repo => repo.id === repoId)));
    return team.find(agent => !engines.has(agent!.cli)) || team[0];
  }

  async function pollAutomation(projectId: string, { ignoreInterval = false } = {}) {
    const project = getState().projects.find(item => item.id === projectId);
    const config = project?.autonomy;
    if (!project || !hasDev(project) || project.sample || !config || config.paused || config.mode === 'manual' || config.label?.toLowerCase() === proposalLabel || automationPolls.has(projectId)) return;
    if (!ignoreInterval && project.poll && Date.now() - Date.parse(project.poll.date) < 55_000) return;
    automationPolls.add(projectId);
    try {
      const tasks = getState().tasks.filter(task => task.project === projectId && task.automatic?.policy === config.id);
      const pending = tasks.find(task => task.status === 'ready' && !task.comparison && !isMerged(task) && !['merged', 'draft', 'blocked', 'error'].includes(task.automatic.stage));
      const parallel = config.mode === 'merge' ? 1 : config.parallel || 1;
      if (pending) {
        await processAutomation(project, pending);
        if (parallel === 1) {
          updatePoll(project, 'ok', 'Suivi des validations et des PR.');
          return;
        }
      }
      const running = getState().tasks.filter(task => task.project === projectId && task.automatic?.policy === config.id && activeTask(task)).length;
      if (running >= parallel) {
        updatePoll(project, 'ok', running > 1 ? running + ' missions sont en cours.' : 'Une mission est en cours.');
        return;
      }
      const developer = availableDeveloper(project, config);
      if (!developer) {
        updatePoll(project, 'ok', 'Aucun développeur disponible : ' + running + ' mission(s) en cours.');
        return;
      }
      const label = config.issueSource === 'unassigned' ? undefined : config.label;
      for (const id of config.repos) {
        const repo = belongs(getState().repos, id, projectId);
        if (!repo) continue;
        const issues = await eligibleIssues(repo, label);
        const issue = issues.find((issue: GithubIssue) => !getState().tasks.some(task => task.project === projectId &&
          task.issue?.origin.toLowerCase() === issue.origin.toLowerCase() && task.issue?.number === issue.number));
        if (!issue) continue;
        const current = getState().projects.find(item => item.id === projectId)?.autonomy;
        if (current?.id !== config.id || current.paused) return;
        const assignee = availableDeveloper(project, config, id);
        if (!assignee) continue;
        taskFromIssue(project, { repo: id, developer: assignee.id, reviewer: config.reviewer, autoFix: 'on' }, issue, {
          mode: config.mode, label, policy: config.id, stage: 'started', detail: 'Issue prise en charge par ' + assignee.name + '.',
        });
        updatePoll(project, 'ok', 'Issue #' + issue.number + ' prise en charge par ' + assignee.name + '.');
        return;
      }
      updatePoll(project, 'ok', label ? 'Aucune nouvelle issue avec le label ' + label + '.' : 'Aucune nouvelle issue ouverte et non assignée à prendre en charge.');
    } catch (error) {
      updatePoll(project, 'error', errorMessage(error).slice(0, 500));
    } finally {
      automationPolls.delete(projectId);
    }
  }

  return { availableDeveloper, automationPolls, automationAllowed, configureAutomation, pollAutomation };
}
