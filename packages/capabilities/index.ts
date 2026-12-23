import type { Readable } from './inbox.js';
import type { Communication } from '../communication/communication.js';
import type { Assistant } from '../assistant/assistant.js';
import type { Enqueue, ProjectModule, Services } from '../core/types.js';
import { allowed, workContext } from '../core/project-modules.js';
import { githubCapability } from './github.js';
import { inboxCapability, inboxKinds, pendingItem } from './inbox.js';
import { journalCapability } from './journal.js';
import { memoryCapability } from './memory.js';
import { postsCapability } from './posts.js';

/** The assistant of each project, or a single one. */
type AssistantSource = { forProject(id: string): Pick<Assistant, 'capabilities'> } | Pick<Assistant, 'capabilities'>;

export function createCapabilities({ getState, commit, now, required, scopedRepos, projectNotes, notify, assistant, communication }: Pick<Services, 'getState' | 'commit' | 'now' | 'required' | 'scopedRepos' | 'projectNotes' | 'notify'> & { assistant?: AssistantSource; communication?: () => Pick<Communication, 'create' | 'voiceExamples'> }) {

  return function capabilitiesFor(projectId: string, agentId: string, requestedModule?: ProjectModule) {
    const scope = () => {
      const state = getState();
      const project = state.projects.find(item => item.id === projectId);
      const agent = state.agents.find(item => item.project === projectId && item.id === agentId);
      if (!project || !agent) throw new Error('Projet ou agent introuvable.');
      return { project, agent };
    };
    const readable = () => {
      const { project, agent } = scope();
      const repos = new Set(scopedRepos(project, agent).map(repo => repo.id));
      return (item: Parameters<ReturnType<Readable>>[0]) => item.project === projectId && !item.confidential && (!item.repo || repos.has(item.repo)) &&
        (item.repoIds ? item.repoIds.every((id: string) => repos.has(id)) : !(agent.repoIds && item.run));
    };
    const enqueue: Enqueue = (kind, { title, text }, decorate) => {
      const { project, agent } = scope();
      if (!allowed(agent, 'inbox')) throw new Error('Cet agent ne peut pas déposer de proposition.');
      const module = workContext(project, requestedModule);
      if (!inboxKinds[module].includes(kind)) throw new Error('Type de proposition indisponible dans cet espace.');
      const item = pendingItem(projectId, agentId, now(), module, kind,
        { title: required(title, 'Le titre', 160), text: required(text, 'Le texte', 16000) });
      decorate?.(item);
      commit(next => next.inbox.unshift(item));
      notify({ project: project.name, title: item.title, path: 'inbox/' + projectId + '/' + item.id });
      return { id: item.id };
    }
    const { project } = scope();
    function restrict(api: object) {
      const permitted = (key: string) => {
        const { project, agent } = scope();
        workContext(project, requestedModule);
        return allowed(agent, key) && (key !== 'graph' || (allowed(agent, 'mail') && allowed(agent, 'calendar')));
      };
      return  ((Object.fromEntries(Object.entries(api).filter(([key]) => permitted(key)).map(([key, methods]) =>
        [key, Object.fromEntries(Object.entries(methods).map(([name, fn]) => [name, typeof fn !== 'function' ? fn : (...args: unknown[]) => {
          if (!permitted(key)) throw new Error('Accès retiré à cet agent.');
          return fn.apply(methods, args);
        }]))]))) as any);
    }
    const shared = {
      memory: memoryCapability(getState, projectNotes, projectId, readable),
      inbox: inboxCapability(getState, readable, enqueue),
      journal: journalCapability(getState, readable),
    };
    const context = workContext(project, requestedModule);
    // Mail, calendar and graph exist only in the assistant, once an account is connected.
    if (context === 'assistant') return restrict({ ...shared, ...(assistant && ('forProject' in assistant ? assistant.forProject(projectId) : assistant))?.capabilities(enqueue) });
    if (context === 'communication') return restrict(communication ? { ...shared, posts: postsCapability({ getState, projectId, ...communication(), agent: agentId }) } : shared);
    if (context !== 'dev') return restrict(shared);
    return restrict({ ...shared, github: githubCapability({ enqueue, now, repoFor(id: string) {
      const { project, agent } = scope();
      workContext(project, 'dev');
      const repo = scopedRepos(project, agent).find(repo => repo.id === id && repo.path);
      if (!repo) throw new Error('Dépôt inaccessible à cet agent.');
      return repo;
    } }) });
  };
}
