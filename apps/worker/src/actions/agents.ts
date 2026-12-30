import type { ActionContext, ActionInput, Agent, Services } from '../../../../packages/core/types.js';
import { errorMessage } from '../../../../packages/core/errors.js';
import { chosenSkills, roleSkills } from '../../../../packages/agents/skills.js';
import { catalog, hasDev, workContext, isAssistant } from '../../../../packages/core/project-modules.js';
import { randomUUID } from 'node:crypto';
import { runPrompt } from '../../../../packages/agents/runner.js';
import { developmentModes } from '../../../../packages/development/development.js';

// The form sends a development mode; older clients and scripts still send the two flags.
function developmentChoice(input: ActionInput) {
  if (input.developmentMode === undefined) return { agenticDevelopment: input.agenticDevelopment === 'on',
    workspaceDevelopment: ['codex', 'claude'].includes(input.cli) && input.workspaceDevelopment === 'on' };
  if (!developmentModes.includes(input.developmentMode)) throw new Error('Mode de développement inconnu.');
  if (input.developmentMode === 'workspace' && !['codex', 'claude'].includes(input.cli)) throw new Error('La copie Git est réservée à Codex et Claude Code.');
  return { developmentMode: input.developmentMode };
}

export function agentsActions({ clean, required, commit, belongs, getState, drainQueue, now, activeTask, agentModels, modelName, tick, launch }: Pick<Services, 'clean' | 'required' | 'commit' | 'belongs' | 'getState' | 'drainQueue' | 'now' | 'activeTask' | 'agentModels' | 'modelName' | 'tick' | 'launch'>) {
  return {
    async ollamaModels({ reply }: ActionContext) {
      const response = await fetch('http://127.0.0.1:11434/api/tags', { redirect: 'error', signal: AbortSignal.timeout(4000) })
        .catch(() => { throw new Error('Démarre Ollama sur cette machine puis recharge les modèles.'); });
      if (!response.ok) throw new Error('Ollama ne répond pas. Relance le serveur puis recharge les modèles.');
      const { models } =  ((await response.json()) as { models: { name: unknown }[] });
      return reply(200, { models: models.map(item => item.name).filter(name => typeof name === 'string') });
    },
    async prepareTeam({ input, reply, projectId }: ActionContext) {
      if (!Object.hasOwn(agentModels, input.cli)) throw new Error('Sélectionne un moteur.');
      const model = modelName(input.model);
      if (input.cli === 'ollama' && !model) throw new Error('Sélectionne un modèle installé.');
      const roles = [
        { role: 'Développeur', name: 'Camille', instructions: 'Implémente les critères, préserve les données et documente les tests exécutés.' },
        { role: 'Tech Lead', name: 'Sam', instructions: 'Relis les changements et les tests. Signale les régressions et justifie ton verdict.' }
      ];
      const missing = (agents: Agent[], role: string) => !agents.some(a => a.project === projectId && a.role!.toLowerCase() === role.toLowerCase());
      if (!roles.some(item => missing(getState().agents, item.role))) return reply(200, { added: 0 });
      try { await runPrompt({ cli: input.cli, model, timeoutMinutes: 1 }, 'Réponds simplement OK.'); }
      catch (error) { throw new Error('Vérifie le modèle et la connexion au moteur, puis réessaie. ' + errorMessage(error)); }
      let added = 0;
      commit(next => {
        if (!next.projects.some(item => item.id === projectId)) throw new Error('Projet introuvable.');
        for (const preset of roles.filter(item => missing(next.agents, item.role))) {
          next.agents.push({ ...preset, project: projectId, id: randomUUID(), cli: input.cli, model, timeoutMinutes: 15, repoIds: null, developmentMode: 'auto', skills: roleSkills(preset.role) });
          added++;
        }
      });
      return reply(200, { added });
    },
    agent({ input, project, projectId, id }: ActionContext) {
      const dev = hasDev(project);
      const name = required(input.name, 'Le nom de l’agent');
      // The assistant form only asks for a name, an engine and instructions: the rest is fixed here.
      const personal = isAssistant(project);
      const role = personal ? clean(input.role, 120) || belongs(getState().agents, id, projectId)?.role || 'Assistante personnelle' : required(input.role, 'Le rôle');
      if (!Object.hasOwn(agentModels, input.cli)) throw new Error('CLI inconnu.');
      const repoIds = dev && input.repoScope === 'selected'
        ? Object.keys(input).filter(key => key.startsWith('repo:') && input[key] === 'on').map(key => key.slice(5)).filter(repoId => belongs(getState().repos, repoId, projectId))
        : null;
      if (repoIds && !repoIds.length) throw new Error('Sélectionne au moins un dépôt.');
      const timeout = input.timeoutMinutes === undefined && id ? String(belongs(getState().agents, id, projectId)?.timeoutMinutes || '') : clean(input.timeoutMinutes, 3);
      if (timeout && !/^([1-9]|[1-5]\d|60)$/.test(timeout)) throw new Error('Le délai doit être compris entre 1 et 60 minutes.');
      if (input.cli === 'ollama' && !modelName(input.model)) throw new Error('Indique un modèle Ollama installé.');
      const security = dev && role.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase() === 'securite';
      const externalSecurity = security && input.securityMode === 'external';
      if (security && !externalSecurity && input.cli !== 'ollama') throw new Error('Choisis Ollama ou autorise les moteurs externes pour le rôle Sécurité.');
      const capabilities = input.capabilities;
      const available = catalog(project).map(item => item.key);
      if (capabilities !== undefined && (!Array.isArray(capabilities) || capabilities.some(key => !available.includes(key))))
        throw new Error('Capacité indisponible sur ce projet.');
      const value = { project: projectId, name, role, ...(capabilities ? { capabilities: [...new Set(capabilities)] } : {}), cli: input.cli, model: modelName(input.model),
        timeoutMinutes: timeout ? Number(timeout) : null, instructions: clean(input.instructions, 6000), codeMode: personal || input.codeMode === 'on',
        ...(dev ? { security, externalSecurity, repoIds, githubBacklog: input.githubBacklog === 'on',
          ...developmentChoice(input),
          createIssues: !security && input.createIssues === 'on', skills: chosenSkills(input) } : {}) };

      commit(next => {
        const existing = belongs(next.agents, id, projectId);
        if (existing && dev && input.developmentMode !== undefined) { delete existing.agenticDevelopment; delete existing.workspaceDevelopment; }
        if (existing) Object.assign(existing, value);
        else next.agents.push({ id: randomUUID(), ...value } as Agent);
      });
    },
    // Only the agents that never had a choice: a person may have left every skill unticked on purpose.
    teamSkills({ reply, projectId }: ActionContext) {
      const waiting = (agent: Agent) => agent.project === projectId && !agent.skills && roleSkills(agent.role).length > 0;
      const updated = getState().agents.filter(waiting).length;
      if (updated) commit(next => { for (const agent of next.agents) if (waiting(agent)) agent.skills = roleSkills(agent.role); });
      return reply(200, { updated });
    },
    agentRemove({ project, projectId, id }: ActionContext) {
      if (!belongs(getState().agents, id, projectId)) throw new Error('Agent introuvable.');
      if (getState().runs.some(run => run.project === projectId && run.agent === id && ['queued', 'running'].includes(run.status)) ||
        getState().tasks.some(task => task.project === projectId && activeTask(task) && [task.developer, task.reviewer].includes(id))) {
        throw new Error('Cet agent a une mission en attente ou en cours.');
      }
      const autonomy = project.autonomy;
      if (autonomy && autonomy.mode !== 'manual' && [autonomy.developer, autonomy.reviewer].includes(id)) {
        throw new Error('Cet agent est utilisé par le workflow GitHub. Modifie le workflow avant de le supprimer.');
      }
      commit(next => {
        for (const schedule of next.schedules) {
          if (schedule.project === projectId && (schedule.updateDeveloper === id || schedule.updateReviewer === id))
            Object.assign(schedule, { updateDeveloper: null, updateReviewer: null, updatePolicy: null });
        }
        next.schedules = next.schedules.filter(item => item.project !== projectId || item.agent !== id);
        next.agents = next.agents.filter(item => item.project !== projectId || item.id !== id);
      });
    },
    schedule({ input, project, projectId, id, agent }: ActionContext) {
      if (!agent) throw new Error('Sélectionne un agent.');
      const hourly = input.day === 'hourly';
      if (input.day !== 'available' && !hourly && (!/^(daily|[0-6])$/.test(input.day) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.time))) throw new Error('Horaire invalide.');
      const limit = (value: unknown, fallback: number, maximum: number) => {
        const number = value == null || value === '' ? fallback : Number(value);
        if (!Number.isInteger(number) || number < 1 || number > maximum) throw new Error('Renseigne des limites entre 1 et ' + maximum + '.');
        return number;
      };
      const proposalLimit = limit(input.proposalLimit, 3, 10);
      const pendingLimit = limit(input.pendingLimit, 9, 100);
      const proposalMode = input.proposalMode === 'on' ? true : input.proposalMode === 'off' ? false : undefined;
      const existingSchedule = belongs(getState().schedules, id, projectId);
      const module = workContext(project, input.module ?? (existingSchedule ? existingSchedule.module ?? 'dev' : undefined));
      const updateDeveloper = input.updateDeveloper || null;
      const updateReviewer = updateDeveloper && (input.updateReviewer || agent.id);
      if (updateDeveloper) {
        const developer = belongs(getState().agents, updateDeveloper, projectId);
        const reviewer = belongs(getState().agents, updateReviewer, projectId);
        if (module !== 'dev' || !agent.security || !developer || !reviewer || reviewer.id === developer.id)
          throw new Error('Choisis un agent Sécurité, un développeur et un relecteur distinct du développeur.');
        if (!agent.externalSecurity && [agent, developer, reviewer].some(a => a.cli !== 'ollama'))
          throw new Error('Le mode strict de l’agent Sécurité exige Ollama pour les trois rôles.');
        if (input.day === 'available') throw new Error('Choisis une fréquence récurrente pour les PR de sécurité.');
      }
      const value = { updateDeveloper, updateReviewer, updateDevModel: modelName(input.updateDevModel),
        updateReviewModel: modelName(input.updateReviewModel), externalSecurity: agent.externalSecurity === true, updatePolicy: updateDeveloper ? randomUUID() : null, module, proposalMode, proposalLimit, pendingLimit, project: projectId, agent: agent.id, model: modelName(input.model), title: required(input.title, 'Le titre'), instructions: clean(input.instructions, 6000), day: input.day,
        time: input.day === 'available' || hourly ? null : input.time, active: input.active === 'on', changed: now(), lastSlot: null };
      commit(next => {
        const existing = belongs(next.schedules, id, projectId);
        if (existing) {
          if (existing.agent !== agent.id || (existing.module ?? 'dev') !== module) delete existing.analysisCursor;
          Object.assign(existing, value);
          for (const run of next.runs.filter(run => run.scheduleId === id && run.status === 'queued')) {
            run.status = 'canceled';
            run.error = 'La planification a été remplacée.';
          }
        }
        else next.schedules.push({ id: randomUUID(), ...value });
      });
      tick();
    },
    scheduleNow({ reply, project, projectId, id }: ActionContext) {
      const schedule = belongs(getState().schedules, id, projectId);
      if (!schedule) throw new Error('Planification introuvable.');
      workContext(project, schedule.module ?? 'dev');
      const scheduledAgent = belongs(getState().agents, schedule.agent, projectId);
      if (!scheduledAgent) throw new Error('Agent de la planification introuvable.');
      const pending = getState().runs.find(run => run.scheduleId === id && run.status === 'queued');
      if (pending && (schedule.active || schedule.day === 'available')) {
        if (!schedule.active) commit(next => { belongs(next.schedules, id, projectId)!.active = true; });
        drainQueue();
        return reply(200, { id: pending.id });
      }
      if (schedule.day === 'available' && schedule.lastSlot !== 'available') {
        if (!schedule.active) commit(next => { belongs(next.schedules, id, projectId)!.active = true; });
        tick();
        return reply(200, { id: getState().runs.find(run => run.scheduleId === id)?.id });
      }
      return reply(200, { id: launch(project, scheduledAgent, schedule.title, schedule.instructions, schedule, undefined, null, schedule.model) });
    },
    scheduleRemove({ projectId, id }: ActionContext) {
      if (!belongs(getState().schedules, id, projectId)) throw new Error('Planification introuvable.');
      commit(next => {
        for (const run of next.runs.filter(run => run.scheduleId === id && run.status === 'queued')) {
          Object.assign(run, { status: 'canceled', error: 'La planification a été supprimée.' });
        }
        for (const schedule of next.schedules) {
          if (schedule.project === projectId && schedule.updateDeveloper === id)
            Object.assign(schedule, { updateDeveloper: null, updatePolicy: null });
        }
        next.schedules = next.schedules.filter(item => item.project !== projectId || item.id !== id);
      });
    },
    toggle({ projectId, id }: ActionContext) {
      commit(next => {
        const item = belongs(next.schedules, id, projectId);
        if (!item) throw new Error('Planification introuvable.');
        const pending = next.runs.some(run => run.scheduleId === item.id && run.status === 'queued');
        Object.assign(item, { active: !item.active, changed: now(), lastSlot: pending ? item.lastSlot : null });
      });
      tick();
    },
    run({ input, reply, project, projectId, agent }: ActionContext) {
      if (!agent) throw new Error('Sélectionne un agent.');
      return reply(200, { id: launch(project, agent, required(input.title, 'Le titre'), clean(input.instructions, 6000), null, null, belongs(getState().inbox, input.source, projectId), modelName(input.model), null, null, null, input.module) });
    },
  };
}
