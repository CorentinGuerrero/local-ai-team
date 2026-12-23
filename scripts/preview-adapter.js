import { previewSeed } from './preview-seed.mjs';
import { lessonOutcomes, lessonDuplicates, relateLessons, restoreLesson } from '../packages/core/lesson-analysis.js';
import { classifyRequest, defaultTeam, requestRepo, requestTitle } from '../apps/worker/src/actions/ask.js';

export const isPreview = true;
export { api as request };

const previewKey = 'atelier-preview-v4';
let previewState;
try { previewState = JSON.parse(localStorage.getItem(previewKey)); } catch {}
previewState ||= previewSeed;
previewState.assistant ||= { id: 'personal-assistant', name: 'Mon assistant', type: 'assistant', modules: [], sample: true };
previewState.journal ||= [];
previewState.lessons ||= [];
for (const run of previewState.runs.filter(run => run.status === 'running')) {
  run.status = 'failed';
  run.error = 'L’aperçu a été rechargé pendant la mission.';
}
function previewSave() {
  try { localStorage.setItem(previewKey, JSON.stringify(previewState)); } catch {}
}
function previewDrain() {
  for (const run of [...previewState.runs].reverse()) {
    if (run.status !== 'queued' || previewState.runs.some(other => other.agent === run.agent && other.status === 'running')) continue;
    const schedule = previewState.schedules.find(item => item.id === run.scheduleId);
    if (schedule && !schedule.active) continue;
    if (schedule?.day === 'available') schedule.active = false;
    run.status = 'running';
    setTimeout(() => {
      run.status = 'done';
      previewState.inbox.unshift({ id: 'result-' + run.id, project: run.project, module: run.module, run: run.id, agent: run.agent, title: run.title, status: 'pending',
        text: 'Mission simulée · Exemple de résultat disponible dans la boîte de réception.' });
      previewDrain();
      previewSave();
    }, 750);
  }
}
function previewEnqueue(source, project, scheduleId) {
  const run = {
    id: 'run-' + Date.now() + '-' + previewState.runs.length, project: project.id, module: source.module ?? (project.type === 'assistant' ? 'assistant' : project.modules?.[0] ?? 'dev'), agent: source.agent, title: source.title,
    model: source.model || previewState.agents.find(agent => agent.id === source.agent)?.model,
    date: new Date().toISOString(), trigger: scheduleId ? 'À la disponibilité' : 'Manuel', status: 'queued', scheduleId,
  };
  previewState.runs.unshift(run);
  previewDrain();
  previewSave();
  return { id: run.id };
}
async function api(command) {
  if (!command) {
    previewDrain();
    return structuredClone({ ...previewState,
      lessonOutcomes: Object.fromEntries(lessonOutcomes(previewState.tasks || [])),
      lessonDuplicates: lessonDuplicates(previewState.lessons),
    });
  }
  const store = previewState;
  const project = store.projects.find(item => item.id === command.project) || (store.assistant.id === command.project ? store.assistant : undefined);
  const id = command.id || 'demo-' + Date.now();
  const by = (key, itemId = id) => store[key].find(item => item.id === itemId);
  function put(key, fields) {
    const existing = by(key);
    if (existing) Object.assign(existing, fields);
    else store[key].push({ id, project: project.id, ...fields });
  }
  switch (command.action) {
    case 'project': {
      const value = { id, name: command.name, description: command.description, modules: command.modules ?? ['dev'], sample: true };
      if (!value.modules.length) throw new Error('Choisis au moins un module valide pour le projet.');
      const existing = by('projects');
      if (existing) Object.assign(existing, value);
      else store.projects.push(value);
      previewSave();
      return { id };
    }
    case 'repo':
      put('repos', { name: command.name, path: command.path });
      break;
    case 'repoRemove':
      store.repos = store.repos.filter(item => item.id !== id);
      for (const agent of store.agents) if (agent.repoIds) agent.repoIds = agent.repoIds.filter(repoId => repoId !== id);
      break;
    case 'agentRemove':
      store.agents = store.agents.filter(item => item.id !== id);
      store.schedules = store.schedules.filter(item => item.agent !== id);
      break;
    case 'scheduleRemove':
      for (const run of store.runs.filter(run => run.scheduleId === id && run.status === 'queued')) run.status = 'canceled';
      store.schedules = store.schedules.filter(item => item.id !== id);
      break;
    case 'projectBudget':
      project.budget = { dailyCalls: Number(command.dailyCalls) || null };
      break;
    case 'projectRemove':
      if (project.type === 'assistant') throw new Error('L’assistant personnel ne peut pas être supprimé.');
      if (command.confirm?.trim() !== project.name) throw new Error('Saisis le nom exact du projet pour confirmer.');
      store.projects = store.projects.filter(item => item.id !== project.id);
      for (const key of ['repos', 'agents', 'schedules', 'runs', 'inbox', 'tasks']) store[key] = store[key].filter(item => item.project !== project.id);
      break;
    case 'repoTest':
      by('repos').test = { mode: command.mode || 'container', image: command.mode === 'local' ? '' : command.image,
        command: command.command, checks: command.checks.split('\n').filter(Boolean) };
      break;
    case 'agent': {
      const { name, role, cli, instructions, repoScope } = command;
      const repoIds = repoScope === 'selected' ? Object.keys(command).filter(key => key.startsWith('repo:')).map(key => key.slice(5)) : null;
      if (repoIds && !repoIds.length) throw new Error('Sélectionne au moins un dépôt.');
      put('agents', { name, role, cli, instructions, repoIds, developmentMode: command.developmentMode || 'auto',
        tokenRates: command.inputTokenRate && command.outputTokenRate ? { input: Number(command.inputTokenRate), output: Number(command.outputTokenRate) } : null, model: command.model || '', githubBacklog: command.githubBacklog === 'on', timeoutMinutes: Number(command.timeoutMinutes) || null, createIssues: command.createIssues === 'on' });
      break;
    }
    case 'schedule': {
      const { agent, title, instructions, day, time } = command;
      for (const run of store.runs.filter(run => run.scheduleId === id && run.status === 'queued')) run.status = 'canceled';
      put('schedules', { module: command.module ?? project.modules?.[0] ?? 'assistant', agent, title, instructions, day, proposalMode: command.proposalMode === 'auto' ? undefined : command.proposalMode === 'on', proposalLimit: Number(command.proposalLimit) || 3, pendingLimit: Number(command.pendingLimit) || 9, time: day === 'available' ? null : time, model: command.model || '', active: command.active === 'on' });
      if (day === 'available' && command.active === 'on') previewEnqueue(command, project, id);
      break;
    }
    case 'toggle': {
      const schedule = by('schedules');
      schedule.active = !schedule.active;
      if (schedule.day === 'available' && schedule.active && !store.runs.some(run => run.scheduleId === id && run.status === 'queued')) {
        previewEnqueue(schedule, project, id);
      }
      previewDrain();
      break;
    }
    case 'memory':
      store.memories[project.id] = command.text;
      break;
    case 'lesson':
      Object.assign(store.lessons.find(item => item.id === id), { status: command.status });
      break;
    case 'lessonRelate':
      relateLessons(store.lessons, by('lessons'), by('lessons', command.target), command.relation, new Date().toISOString());
      break;
    case 'lessonRestore':
      restoreLesson(by('lessons'));
      break;
    case 'lessonAdd':
      store.lessons.unshift({ id, project: project.id, text: command.text, status: 'accepted', date: new Date().toISOString(), manual: true });
      break;
    case 'issueDecision': {
      const issue = by('inbox')?.createdIssues?.find(item => item.url === command.url);
      if (!issue) throw new Error('Issue introuvable.');
      issue.status = command.status;
      break;
    }
    case 'decision':
      Object.assign(by('inbox'), { status: command.status, reason: command.reason });
      break;
    case 'scheduleNow': {
      const schedule = by('schedules');
      const pending = store.runs.find(run => run.scheduleId === id && run.status === 'queued');
      if (pending && (schedule.active || schedule.day === 'available')) {
        schedule.active = true;
        previewDrain();
        previewSave();
        return { id: pending.id };
      }
      return previewEnqueue(schedule, project);
    }
    case 'objectiveApprove': {
      const run = by('runs');
      if (run.objective.question && !command.answer?.trim()) throw new Error('Réponds à la question de l’équipe.');
      if (run.objective.task) return { id: run.objective.task };
      const task = await api({ action: 'task', project: project.id, kind: 'code', title: run.title, developer: run.objective.developer,
        reviewer: run.objective.reviewer, ['repo:' + run.objective.repo]: 'on', autoFix: 'on' });
      Object.assign(run.objective, { task: task.id, plan: command.plan, answer: command.answer });
      by('tasks', task.id).objectiveId = run.id;
      previewSave();
      return task;
    }
    case 'ask': {
      const request = classifyRequest(command.text, { dev: (project.modules ?? ['dev']).includes('dev'), intent: command.intent });
      if (request.kind === 'question') throw new Error('Les discussions sont disponibles dans le service local. Formule une demande d’évolution pour l’essayer ici.');
      const team = defaultTeam(store.agents.filter(agent => agent.project === project.id));
      const repo = requestRepo(store.repos.filter(item => item.project === project.id), command.text, request.origin || '');
      if (!team.developer || !team.reviewer || !repo) throw new Error('Associe un dépôt et deux agents à ce projet.');
      if (request.kind !== 'objective') {
        const task = await api({ action: 'task', project: project.id, kind: request.kind === 'pull' ? 'pull' : 'code', number: request.number,
          title: '#' + request.number + ' · Issue d’exemple', developer: team.developer.id, reviewer: team.reviewer.id, repo: repo.id, ['repo:' + repo.id]: 'on' });
        return { kind: 'mission', id: task.id };
      }
      const run = { id: 'goal-' + Date.now(), project: project.id, title: requestTitle(command.text), agent: team.planner.id, status: 'done', date: new Date().toISOString(),
        trigger: 'Manuel', instructions: command.text, objective: { repo: repo.id, developer: team.developer.id, reviewer: team.reviewer.id, mode: 'manual',
          plan: '1. Reprendre la demande dans le dépôt ' + repo.name + '.\n2. Ajouter un test qui la vérifie.', question: '' } };
      store.runs.unshift(run);
      previewSave();
      return { kind: 'objective', id: run.id };
    }
    case 'diagnostics': return { results: ['Aperçu hors ligne · lance npm run doctor dans le projet réel.'] };
    case 'openPullRequests':
      return { pulls: [{ number: 42, title: 'Mettre à jour la documentation (exemple)', isDraft: false }] };
    case 'run':
      return previewEnqueue(command, project);
    case 'task':
    case 'taskRetry': {
      const existing = command.action === 'taskRetry' ? by('tasks') : null;
      const kind = existing?.kind || command.kind;
      const repos = existing?.repos || (kind === 'pull' ? [command.repo] : Object.keys(command).filter(key => key.startsWith('repo:')).map(key => key.slice(5)));
      if (!repos.length) throw new Error('Sélectionne au moins un dépôt.');
      if (!existing && kind === 'code' && command.reviewer === command.developer) throw new Error('Choisis deux agents distincts.');
      const number = existing?.number || command.number;
      const task = existing || { id, kind, repos, number, project: project.id, reviewer: command.reviewer, developer: command.developer, autoFix: command.autoFix === 'on',
        title: kind === 'pull' ? 'Revue de la PR #' + number : command.title,
        reviewerModelUsed: command.reviewModel || by('agents', command.reviewer)?.model,
        developerModelUsed: command.devModel || by('agents', command.developer)?.model };
      Object.assign(task, { date: new Date().toISOString(), attempt: (task.attempt || 0) + 1, status: kind === 'pull' ? 'reviewing' : 'building' });
      if (!existing) store.tasks.unshift(task);
      setTimeout(() => {
        const diff = 'diff --git a/README.md b/README.md\n--- a/README.md\n+++ b/README.md\n@@ -1 +1,2 @@\n # Documentation\n+Afficher la prochaine séance depuis le tableau de bord.\n';
        const patches = repos.map(id => ({ id, name: by('repos', id)?.name, sha: 'exemple', diff }));
        const firstPass = kind === 'code' && task.attempt === 1;
        if (firstPass && task.autoFix) task.attempt = 2;
        const status = firstPass && !task.autoFix ? 'changes' : 'ready';
        Object.assign(task, {
          status, summary: 'Proposition préparée à partir des dépôts associés.',
          tests: kind === 'code' ? patches.map(patch => ({
            repo: patch.name, state: by('repos', patch.id)?.test?.command ? 'passed' : 'skipped',
            note: by('repos', patch.id)?.test?.command ? 'Exemple de résultat. Les tests sont simulés dans cet aperçu.' : 'Configure la commande de test du dépôt.',
          })) : [],
          review: { verdict: status, comment: status === 'changes' ? 'Traiter le cas où aucune séance n’est prévue.' : 'Le cas du planning vide est couvert. Vérifier les tests avant publication.' },
          ...(kind === 'pull' ? { pull: patches[0] } : { patches }),
        });
        previewSave();
      }, 700);
      previewSave();
      return { id: task.id };
    }
  }
  previewSave();
  return { ok: true };
}
