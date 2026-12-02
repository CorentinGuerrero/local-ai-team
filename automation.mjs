import { randomUUID } from 'node:crypto';
import { isMerged, modifiesCI, sameAutomation, transitionAutomation } from './delivery.mjs';
import { correctionFeedback, eligibleIssues, matchesWorkflowIssue, mergeCheckedPull, proposalLabel, readIssue, remoteGithub } from './github.mjs';

export function createAutomation(/** @type {import('./types.mjs').ServiceContext} */ { getState, commit, belongs, now, clean, scopedRepos, activeTask,
  issueVersion, sendTask, taskFromIssue, journalEntry, releaseRevisions, runCorrection }) {
  const automationPolls = new Set();
  function automationAllowed(task, mode) {
    const current = belongs(getState().tasks, task.id, task.project);
    if (!sameAutomation(current, task) || current.comparison || isMerged(current)) return false;
    const project = getState().projects.find(item => item.id === task.project);
    const config = project?.autonomy;
    if (!config || config.paused || config.id !== task.automatic?.policy || !config.repos.includes(task.repos[0])) return false;
    if (mode === 'merge') return config.mode === 'merge' && task.automatic.mode === 'merge';
    return config.mode === 'draft' || config.mode === 'merge';
  }
  function updatePoll(project, status, detail) {
    commit(next => {
      next.projects.find(item => item.id === project.id).poll = { status, detail, date: now() };
    });
  }
  function configureAutomation(project, input) {
    const mode = input.mode;
    if (project.sample || !['manual', 'draft', 'merge'].includes(mode)) throw new Error('Configure un projet réel et sélectionne un niveau d’autonomie.');
    const configs = Object.keys(input).filter(key => key.startsWith('repo:') && input[key] === 'on').map(key => key.slice(5));
    const label = clean(input.label, 50) || 'local-ai-team-ready';
    if (!/^[\w.-]{1,50}$/.test(label)) throw new Error('Utilise un label GitHub sans espace ni virgule.');
    if (label.toLowerCase() === proposalLabel) throw new Error('Le label ' + proposalLabel + ' est réservé aux propositions des agents.');
    const developer = belongs(getState().agents, input.developer, project.id);
    const reviewer = belongs(getState().agents, input.reviewer, project.id);
    if (mode !== 'manual') {
      if (!developer || !reviewer || developer.id === reviewer.id || !configs.length) throw new Error('Sélectionne deux agents et au moins un dépôt.');
      const allowed = scopedRepos(project, developer).filter(repo => scopedRepos(project, reviewer).some(other => other.id === repo.id));
      if (configs.some(id => !allowed.some(repo => repo.id === id))) throw new Error('Les deux agents doivent pouvoir lire les dépôts sélectionnés.');
    }
    if (mode === 'merge' && (input.confirmMerge !== 'on' || configs.some(id => !belongs(getState().repos, id, project.id)?.test?.checks?.length))) {
      throw new Error('Confirme le merge autonome et configure au moins un contrôle CI pour chaque dépôt sélectionné.');
    }
    const previous = project.autonomy;
    const limit = (value, previous) => {
      if (value === undefined) return previous ?? null;
      if (value === '') return null;
      const number = Number(value);
      if (!Number.isSafeInteger(number) || number < 1 || number > 10_000) throw new Error('Indique un budget entre 1 et 10 000 appels ou laisse le champ vide.');
      return number;
    };
    const budget = { dailyCalls: limit(input.dailyCalls, project.budget?.dailyCalls) };
    const config = { mode, label, repos: configs, developer: developer?.id, reviewer: reviewer?.id,
      issueSource: /** @type {'unassigned' | undefined} */ (input.issueSource === 'unassigned' ? 'unassigned' : undefined),
      ...(input.repairGithub === 'on' ? { repairGithub: true } : {}) };
    const unchanged = previous && Object.keys(config).every(key => JSON.stringify(previous[key]) === JSON.stringify(config[key]));
    // A policy change invalidates in-flight authorization. Restarting an unchanged policy preserves it.
    commit(next => {
      const current = next.projects.find(item => item.id === project.id);
      current.budget = budget;
      current.autonomy = { ...config, paused: previous?.paused || false, ...(input.polish === 'on' ? { polish: true } : {}),
        id: unchanged && Boolean(previous.repairGithub) === Boolean(config.repairGithub) ? previous.id : randomUUID() };
    });
  }

  function updateAutomation(expected, changes) {
    let updated;
    commit(next => {
      updated = transitionAutomation(belongs(next.tasks, expected.id, expected.project), expected, changes, now);
    });
    return updated;
  }

  async function processAutomation(project, task) {
    const patch = task.patches?.[0];
    const auto = task.automatic;
    const mode = auto.mode;
    if (!patch || task.patches.length !== 1 || task.status !== 'ready' || !automationAllowed(task, mode)) return;
    const update = changes => updateAutomation(task, changes);
    try {
      if (patch.files.some(modifiesCI)) {
        update({ stage: 'blocked', detail: 'Les changements de configuration CI passent en validation manuelle.' });
        return;
      }
      const repo = belongs(getState().repos, patch.id, project.id);
      if (!repo || (await remoteGithub(repo)).toLowerCase() !== patch.origin.toLowerCase()) throw new Error('Le dépôt GitHub associé a changé.');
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
      const mayPublish = () => automationAllowed(task, mode) && sameRepo() && testsCurrent();
      if (!['done', 'sending'].includes(task.publication?.state)) {
        const issue = await readIssue(task.issue.origin, task.issue.number);
        if (!matchesWorkflowIssue(issue, auto.label) || issueVersion(issue) !== task.issue.version) {
          update({ stage: 'blocked', detail: 'L’issue a été modifiée ou ne remplit plus les conditions de prise en charge.' });
          return;
        }
        const current = belongs(getState().tasks, task.id, project.id);
        if (!automationAllowed(task, mode) || current.publication?.state !== task.publication?.state || !sameRepo()) return;
        if (!testsCurrent()) {
          update({ stage: 'blocked', detail: 'Relance la mission avec la configuration de tests actuelle.' });
          return;
        }
        const text = task.publication?.text || [task.summary, 'Closes #' + task.issue.number, '### Revue Local AI Team', task.review.comment].join('\n\n');
        await sendTask(project, current, { text, revision: current.candidate, approved: 'on' }, { mayWrite: mayPublish });
        if (!update({ stage: mode === 'merge' ? 'waiting' : 'draft', detail: mode === 'merge' ? 'PR ouverte, attente de la CI et des règles GitHub.' : 'PR publiée en brouillon.' })) return;
        task = belongs(getState().tasks, task.id, project.id);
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
          const current = belongs(next.tasks, task.id, task.project);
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
      if (merge.repair && eligible && stillAllowed() && project.autonomy.repairGithub && !task.githubRepair &&
          currentRepo().test?.mode === 'container' && currentRepo().test.image && currentRepo().test.command) {
        const access = await correctionFeedback(task, patch, merge.failedChecks);
        const feedback = await access.collect();
        if (!stillAllowed()) return;
        const testRepo = currentRepo();
        const result = await runCorrection(task, testRepo, access, feedback, () => {
          commit(next => { belongs(next.tasks, task.id, task.project).githubRepair = { attempted: true }; });
        });
        if (!result) return;
        const current = belongs(getState().tasks, task.id, task.project);
        if (!sameAutomation(current, task)) {
          releaseRevisions([result.patch]);
          return;
        }
        commit(next => { belongs(next.tasks, task.id, task.project).githubRepair = { attempted: true, result: { ...result, testConfig: JSON.stringify(testRepo.test) } }; });
        return;
      }
      const updated = update({ stage: merge.state === 'waiting' && !eligible ? 'blocked' : merge.state,
        detail: merge.state === 'merged' ? 'PR fusionnée par GitHub.' : eligible ? merge.reason : 'L’issue a été modifiée ou ne remplit plus les conditions de prise en charge.', mergeSha: merge.sha });
      if (updated && merge.state === 'merged') {
        journalEntry(project.id, { kind: 'merge', title: '« ' + task.title + ' » fusionnée par le workflow', links: [task.publication.links[patch.id]] });
      }
    } catch (error) {
      update({ stage: 'error', detail: error.message.slice(0, 500) });
      throw error;
    }
  }

  async function pollAutomation(projectId, { ignoreInterval = false } = {}) {
    const project = getState().projects.find(item => item.id === projectId);
    const config = project?.autonomy;
    if (!project || project.sample || !config || config.paused || config.mode === 'manual' || config.label?.toLowerCase() === proposalLabel || automationPolls.has(projectId)) return;
    if (!ignoreInterval && project.poll && Date.now() - Date.parse(project.poll.date) < 55_000) return;
    automationPolls.add(projectId);
    try {
      const tasks = getState().tasks.filter(task => task.project === projectId && task.automatic?.policy === config.id);
      const pending = tasks.find(task => task.status === 'ready' && !task.comparison && !isMerged(task) && !['merged', 'draft', 'blocked', 'error'].includes(task.automatic.stage));
      if (pending) {
        await processAutomation(project, pending);
        updatePoll(project, 'ok', 'Suivi des validations et des PR.');
        return;
      }
      if (tasks.some(activeTask)) {
        updatePoll(project, 'ok', 'Une mission est en cours.');
        return;
      }
      const label = config.issueSource === 'unassigned' ? undefined : config.label;
      for (const id of config.repos) {
        const repo = belongs(getState().repos, id, projectId);
        if (!repo) continue;
        const issues = await eligibleIssues(repo, label);
        const issue = issues.find(issue => !getState().tasks.some(task => task.project === projectId &&
          task.issue?.origin.toLowerCase() === issue.origin.toLowerCase() && task.issue?.number === issue.number));
        if (!issue) continue;
        const current = getState().projects.find(item => item.id === projectId)?.autonomy;
        if (current?.id !== config.id || current.paused) return;
        taskFromIssue(project, { repo: id, developer: config.developer, reviewer: config.reviewer, autoFix: 'on' }, issue, {
          mode: config.mode, label, policy: config.id, stage: 'started', detail: 'Issue prise en charge par Local AI Team.',
        });
        updatePoll(project, 'ok', 'Issue #' + issue.number + ' prise en charge.');
        return;
      }
      updatePoll(project, 'ok', label ? 'Aucune nouvelle issue avec le label ' + label + '.' : 'Aucune nouvelle issue ouverte et non assignée à prendre en charge.');
    } catch (error) {
      updatePoll(project, 'error', error.message.slice(0, 500));
    } finally {
      automationPolls.delete(projectId);
    }
  }

  return { automationPolls, automationAllowed, configureAutomation, pollAutomation };
}
