import { overview, accountsPage, communication, decisions } from './dashboard.js';
import { memory, usagePanel, workflowPage } from './memory-view.js';
import { discussionTurns, goalRows, taskRows, detailRoute, discussionPage, objectivePage, taskDetail } from './missions.js';
import { days, moduleLabels, modulesOf, dateLabel, runLabels, empty, engines, icon, isPreview, items, workspaceRoute, hasDev, view } from './ui.js';

export function screenFor(page, route = '') {
  const id = view.project?.id;
  const base = { page, icon, projectId: id };
  if (!view.project) return { ...base, home: overview() };
  const [kind, projectId, detailId] = route.split('/');
  if (kind === 'discussion' || (hasDev() && ['objectif', 'mission'].includes(kind))) {
    const item = projectId === id && items(kind === 'mission' ? 'tasks' : 'runs').find(row => row.id === detailId);
    const detail = { ...base, title: item?.title || 'Introuvable' };
    if (kind === 'mission' && item && !isPreview) {
      return { ...detail, resource: { url: '/api/task?' + new URLSearchParams({ project: id, id: item.id }), display: taskDetail } };
    }
    if (kind === 'discussion' && item?.discussion?.id === detailId) return { ...detail, thread: discussionPage(item) };
    if (kind === 'mission' && item) return { ...detail, mission: taskDetail(item) };
    if (item?.objective) return { ...detail, objective: objectivePage(item) };
    return detail;
  }
  switch (page) {
    case 'memory':
      return { ...base, memory: memory(), notes: view.state.memories?.[id] || '',
        resource: isPreview ? undefined : { url: '/api/memory?' + new URLSearchParams({ project: id }), display: ({ notes }) => notes } };
    case 'agents': case 'repos': case 'schedules': case 'activity': case 'discussions':
      return { ...base, collections: {
        agents: items('agents'), runs: items('runs'), repos: items('repos'), schedules: items('schedules'),
        personal: view.project.type === 'assistant', projectName: view.project.name, dev: hasDev(), preview: isPreview,
        modules: modulesOf(view.project), search: view.searches.get(page) || '',
        engines, days, moduleLabels, runLabels, dateLabel, usage: usagePanel,
        discussionStatus: key => discussionTurns(key)[0].status, discussionLink: key => '#' + detailRoute('discussion', key),
      } };
    case 'mails':
      return { ...base, mailbox: { connected: Boolean(view.project.accounts?.length), accounts: '#' + workspaceRoute('accounts'),
        projects: view.state.projects.filter(project => !project.sample),
        mails: (view.project.mails || []).map(mail => ({ ...mail, date: dateLabel(mail.date), until: mail.waitingUntil && dateLabel(mail.waitingUntil) })) } };
    case 'work': {
      const goals = items('runs').filter(run => run.objective);
      const tasks = items('tasks').filter(task => !task.objectiveId);
      return { ...base, work: { id, icon, preview: isPreview, board: view.state.boardAvailable && !isPreview,
        search: view.searches.get('work') || '', count: goals.length + tasks.length, tasks: taskRows(tasks),
        goals: goalRows(goals) || empty('layers', 'Aucun objectif', 'Décris le résultat attendu, le plan t’est soumis avant le développement.') } };
    }
    case 'communication': return { ...base, communication: communication() };
    case 'inbox': return { ...base, inbox: decisions() };
    case 'accounts': return { ...base, accounts: accountsPage() };
    case 'workflow': return { ...base, workflow: workflowPage() };
    default: return { ...base, home: overview() };
  }
}
