import type { Run, Task } from '../../../packages/core/types.js';
import { overview, accountsPage, communication, decisions } from './dashboard.js';
import { memory, usagePanel, workflowPage } from './memory-view.js';
import { discussionTurns, goalRows, taskRows, detailRoute, discussionPage, objectivePage, taskDetail } from './missions.js';
import { days, moduleLabels, modulesOf, dateLabel, runLabels, empty, engines, isPreview, items, workspaceRoute, hasDev, view } from './ui.js';

export function screenFor(page: string, route = '') {
  if (!view.project) return { page, projectId: undefined, home: overview() };
  const id = view.project.id;
  const base = { page, projectId: id };
  const [kind, projectId, detailId] = route.split('/');
  if (kind === 'discussion' || (hasDev() && ['objectif', 'mission'].includes(kind))) {
    const item = projectId === id ? (items(kind === 'mission' ? 'tasks' : 'runs') as (Run | Task)[]).find(row => row.id === detailId) : undefined;
    const detail = { ...base, title: item?.title || 'Introuvable' };
    if (kind === 'mission' && item && !isPreview) {
      return { ...detail, resource: { url: '/api/task?' + new URLSearchParams({ project: id, id: item.id }), display: taskDetail } };
    }
    if (kind === 'discussion' && item?.discussion?.id === detailId) return { ...detail, thread: discussionPage(item as Run) };
    if (kind === 'mission' && item) return { ...detail, mission: taskDetail(item as Task) };
    if (item?.objective) return { ...detail, objective: objectivePage(item as Run) };
    return detail;
  }
  switch (page) {
    case 'memory':
      return { ...base, memory: memory(), notes: view.state!.memories?.[id] || '',
        resource: isPreview ? undefined : { url: '/api/memory?' + new URLSearchParams({ project: id }), display: ({ notes }: { notes: string }) => notes } };
    case 'agents': case 'repos': case 'schedules': case 'activity': case 'discussions':
      return { ...base, collections: {
        agents: items('agents'), runs: items('runs'), repos: items('repos'), schedules: items('schedules'),
        personal: view.project.type === 'assistant', projectName: view.project.name, dev: hasDev(), preview: isPreview,
        modules: modulesOf(view.project), search: view.searches.get(page) || '',
        engines, days, moduleLabels, runLabels, dateLabel, usage: usagePanel,
        discussionStatus: (key: string) => discussionTurns(key)[0].status, discussionLink: (key: string) => '#' + detailRoute('discussion', key),
      } };
    case 'mails':
      return { ...base, mailbox: { connected: Boolean(view.project.accounts?.length), accounts: '#' + workspaceRoute('accounts'),
        projects: view.state!.projects.filter(project => !project.sample),
        mails: (view.project.mails || []).map((mail: { date: string; waitingUntil?: string }) => ({ ...mail, date: dateLabel(mail.date), until: mail.waitingUntil && dateLabel(mail.waitingUntil) })) } };
    case 'work': {
      const goals = items('runs').filter(run => run.objective);
      const tasks = items('tasks').filter(task => !task.objectiveId);
      return { ...base, work: { id, preview: isPreview, board: view.state!.boardAvailable && !isPreview,
        search: view.searches.get('work') || '', count: goals.length + tasks.length, tasks: taskRows(tasks),
        goals: goals.length ? goalRows(goals) : empty('layers', 'Aucun objectif', 'Décris le résultat attendu, le plan t’est soumis avant le développement.') } };
    }
    case 'communication': return { ...base, communication: communication() };
    case 'inbox': return { ...base, inbox: decisions() };
    case 'accounts': return { ...base, accounts: accountsPage() };
    case 'workflow': return { ...base, workflow: workflowPage() };
    default: return { ...base, home: overview() };
  }
}
