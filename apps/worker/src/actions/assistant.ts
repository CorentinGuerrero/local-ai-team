import type { Assistant } from '../../../../packages/assistant/assistant.js';
import type { ActionContext, Project, Services } from '../../../../packages/core/types.js';
import { randomUUID } from 'node:crypto';
import { moduleEnabled } from '../../../../packages/core/project-modules.js';

// Starting team of the assistant: one agent in code mode and its three routines. Activated once an account is connected.
export const assistantRoutines = Object.freeze([
  { key: 'triage', title: 'Tri des mails', day: 'hourly', time: null, instructions: [
    'Lis les mails reçus depuis la dernière heure (mail.search avec "in:inbox newer_than:1h").',
    'Classe chacun avec mail.label : « à traiter » s’il attend une action de ma part, « à lire » s’il m’informe, « sans action » sinon.',
    'Pour chaque mail à traiter, regarde graph.contact(expéditeur) pour l’historique et le projet lié, puis prépare une réponse avec mail.draftReply, dans mon ton.',
    'Renvoie une synthèse courte : mails à traiter et brouillons créés, mails à lire, nombre de mails sans action.'].join('\n') },
  { key: 'daily', title: 'Résumé du jour', day: 'daily', time: '08:00', instructions: [
    'Prépare mon résumé du jour à partir de calendar.events pour aujourd’hui, des mails « à traiter » encore ouverts (mail.search "in:inbox newer_than:2d") et de mail.followUps().',
    'Pour chaque rendez-vous, ajoute ce qu’il faut savoir des participants avec graph.contact.',
    'Renvoie : agenda, mails importants, relances dues.'].join('\n') },
  { key: 'followups', title: 'Relances', day: 'daily', time: '09:00', instructions: [
    'Récupère les relances dues avec mail.followUps().',
    'Pour chacune, prépare une relance courte et polie avec mail.draftReply dans la conversation d’origine.',
    'Renvoie la liste des relances préparées.'].join('\n') },
]);

export function assistantActions({ assistant, commit, getState, now, tick }: Pick<Services, 'commit' | 'getState' | 'now' | 'tick'> & { assistant: Assistant }) {
  const only = (project: Project) => {
    if (!moduleEnabled(project, 'assistant')) throw new Error('Cette action est réservée à Mon assistant.');
  };
  const list = (value: unknown) => String(value || '').split(/[\s,;]+/).map(item => item.trim().toLowerCase()).filter(Boolean).slice(0, 200);
  return {
    googleClient({ input, project }: ActionContext) {
      assistant.saveGoogleClient({ clientId: input.clientId, clientSecret: input.clientSecret });
    },
    async googleCheck({ project, reply }: ActionContext) {
      only(project);
      return reply(200, { checks: await assistant.checkGoogle() });
    },
    googleConnect({ project, reply }: ActionContext) {
      only(project);
      return reply(200, { url: assistant.startGoogle() });
    },
    async googleDisconnect({ input, project, reply }: ActionContext) {
      only(project);
      const revoked = await assistant.disconnect(String(input.account || ''));
      return reply(200, { ok: true, revoked });
    },
    mailMark({ input, project }: ActionContext) {
      only(project);
      assistant.mark({ message: input.message, waitDays: input.waitDays, confidential: input.confidential, project: input.linkProject });
    },
    assistantPrivacy({ input, project }: ActionContext) {
      only(project);
      const addresses = list(input.addresses).filter(item => item.includes('@'));
      const domains = list(input.domains).map(item => item.replace(/^@/, '')).filter(item => /^[\w.-]+\.[a-z]{2,}$/.test(item));
      commit(next => { next.projects.find(p => p.id === project.id)!.confidential = { addresses, domains }; });
    },
    prepareAssistant({ input, project, reply }: ActionContext) {
      only(project);
      const connected = assistant.summary().accounts.length > 0;
      const engine = ['claude', 'codex', 'copilot', 'ollama'].includes(input.cli) ? input.cli : 'claude';
      const model = String(input.model || '').trim().slice(0, 120);
      if (engine === 'ollama' && !model) throw new Error('Indique le modèle Ollama à utiliser.');
      commit(next => {
        let agent = next.agents.find(item => item.project === project.id && item.starter === 'assistant');
        if (!agent) {
          agent = { id: randomUUID(), project: project.id, starter: 'assistant', name: 'Iris', role: 'Assistante personnelle', cli: engine, model,
            timeoutMinutes: null, codeMode: true, instructions: 'Tu m’aides à tenir mes mails et mon agenda. Tu prépares, je valide et j’envoie. Écris dans mon ton, sans formules creuses.' };
          next.agents.push(agent);
        }
        for (const routine of connected ? assistantRoutines : []) {
          if (next.schedules.some(item => item.project === project.id && item.routine === routine.key)) continue;
          next.schedules.push({ id: randomUUID(), project: project.id, module: 'assistant', routine: routine.key, agent: agent.id, model: '', title: routine.title,
            instructions: routine.instructions, day: routine.day, time: routine.time, active: true, proposalMode: false, proposalLimit: 3, pendingLimit: 9,
            changed: now(), lastSlot: null });
        }
      });
      tick();
      return reply(200, { routines: connected });
    },
  };
}
