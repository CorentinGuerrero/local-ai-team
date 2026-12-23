import { hasDev } from '../../packages/core/project-modules.js';
import { boardSchema } from '../../packages/contracts/missions.js';
import { missionPhase } from '../../packages/missions/board.js';

export function missionBoard<T>(state: import('../../packages/core/types.js').State, projectId: string, reply: (status: number, body: unknown) => T) {
  if (!projectId) return reply(400, { error: 'Projet requis.' });
  const project = state.projects.find(item => item.id === projectId);
  if (!project || !hasDev(project)) return reply(404, { error: 'Projet introuvable.' });
  const agents = new Map(state.agents.filter(a => a.project === projectId).map(a => [a.id, a.name]));
  const missions = state.tasks.filter(t => t.project === projectId).map(task => {
    const [phase, label] = missionPhase(task);
    const reviewer = task.kind === 'pull' || task.status === 'reviewing';
    return {
      id: task.id, title: task.confidential ? 'Mission confidentielle' : task.title || 'Sans titre',
      phase, label, agent: agents.get(reviewer ? task.reviewer : task.developer ?? '') || '',
      corrections: task.fixRounds ?? task.loops ?? 0, date: task.events?.at(-1)?.date ?? task.date ?? null,
    };
  });
  return reply(200, boardSchema.parse({ project, missions }));
}
