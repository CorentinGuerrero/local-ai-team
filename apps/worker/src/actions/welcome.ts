import type { ActionContext, Agent, ProjectModule, Services } from '../../../../packages/core/types.js';
import { randomUUID } from 'node:crypto';
import { diagnostics } from '../../../../packages/development/diagnostics.js';
import { parseModules, catalog } from '../../../../packages/core/project-modules.js';
import { roleSkills } from '../../../../packages/agents/skills.js';
import { runPrompt } from '../../../../packages/agents/runner.js';

export function welcomeActions({ commit, required, modelName, agentModels, probe = runPrompt, detect = diagnostics }: Pick<Services, 'commit' | 'required' | 'modelName' | 'agentModels'> & { probe?: typeof runPrompt; detect?: typeof diagnostics }) {
  return {
    async detectEngines({ reply }: ActionContext) {
      const results = await detect();
      return reply(200, { available: Object.keys(agentModels).filter(key =>
        results.includes((key === 'ollama' ? 'Ollama' : agentModels[key]) + ' · disponible')) });
    },
    async welcome({ input, reply }: ActionContext) {
      const modules = parseModules(input.modules);
      const project = { id:randomUUID(), name:required(input.name, 'Le nom du projet'), modules, sample:false, description:'' };
      const cli = input.cli;
      const model = modelName(input.model);
      if (!Object.hasOwn(agentModels, cli) || (cli === 'ollama' && !model)) throw new Error('Choisis un moteur et un modèle disponibles.');
      if (!Array.isArray(input.team) || !input.team.length || input.team.length > 8) throw new Error('Sélectionne au moins un agent.');
      const agents = input.team.map(({ profile, name, role }: { profile: ProjectModule; name: string; role: string }): Agent => {
        if (!modules.includes(profile)) throw new Error('Profil absent de ce projet.');
        const capabilities = catalog({ modules:[profile] }).map(item => item.key).filter(key => key !== 'documents');
        return { id:randomUUID(), project:project.id, name:required(name, 'Le nom'), role:required(role, 'Le rôle', 120),
          cli, model, capabilities, codeMode:profile === 'assistant', instructions:'', repoIds:null, developmentMode:'auto',
          ...(profile === 'dev' ? { skills:roleSkills(role) } : {}) };
      });
      await probe({ cli, model, timeoutMinutes:1 }, 'Réponds simplement OK.');
      commit(next => {
        next.projects.push(project);
        next.agents.push(...agents);
      });
      return reply(200, { id:project.id, agent:agents[0].id });
    },
  };
}
