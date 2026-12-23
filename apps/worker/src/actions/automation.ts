import type { ActionContext, Services } from '../../../../packages/core/types.js';
export function automationActions({ commit, belongs, getState, automationPolls, configureAutomation, pollAutomation, automationAllowed, taskUpdate }: Pick<Services, 'commit' | 'belongs' | 'getState' | 'automationPolls' | 'configureAutomation' | 'pollAutomation' | 'automationAllowed' | 'taskUpdate'>) {
  return {
    autonomy({ input, project }: ActionContext) {
      configureAutomation(project, input);
    },
    autonomyPause({ project, projectId }: ActionContext) {
      if (!project.autonomy || project.autonomy.mode === 'manual') throw new Error('Aucun workflow autonome configuré.');
      commit(next => { next.projects.find(item => item.id === projectId)!.autonomy!.paused = !project.autonomy!.paused; });
    },
    async autonomyNow({ project, projectId }: ActionContext) {
      if (!project.autonomy || project.autonomy.paused || project.autonomy.mode === 'manual') throw new Error('Active le workflow du projet.');
      await pollAutomation(projectId, { ignoreInterval: true });
    },
    async autonomyRetry({ projectId, id }: ActionContext) {
      const task = belongs(getState().tasks, id, projectId);
      if (automationPolls.has(projectId) || !task || !['blocked', 'error'].includes(task.automatic?.stage) || !automationAllowed(task, task.automatic.mode)) {
        throw new Error('Le workflow de cette mission doit être actif pour reprendre.');
      }
      taskUpdate(id, { automatic: { ...task.automatic, stage: 'started', detail: 'Contrôles relancés.' },
        interventions: (task.interventions || 0) + 1 });
      await pollAutomation(projectId, { ignoreInterval: true });
    },
  };
}
