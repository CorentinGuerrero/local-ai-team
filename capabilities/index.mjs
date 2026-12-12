import { allowed, workContext } from '../core/project-modules.mjs';
import { githubCapability } from './github.mjs';
import { inboxCapability, inboxKinds, pendingItem } from './inbox.mjs';
import { journalCapability } from './journal.mjs';
import { memoryCapability } from './memory.mjs';
import { postsCapability } from './posts.mjs';

/** @param {import('../core/types.mjs').ServiceContext} services */
export function createCapabilities({ getState, commit, now, required, scopedRepos, projectNotes, notify, assistant = undefined, communication = undefined }) {
  /** @returns {import('./capabilities.js').Capabilities} */
  return function capabilitiesFor(projectId, agentId, requestedModule = undefined) {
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
      return item => item.project === projectId && !item.confidential && (!item.repo || repos.has(item.repo)) &&
        (item.repoIds ? item.repoIds.every(id => repos.has(id)) : !(agent.repoIds && item.run));
    };
    function enqueue(kind, { title, text }, decorate = null) {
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
    function restrict(api) {
      const permitted = key => {
        const { project, agent } = scope();
        workContext(project, requestedModule);
        return allowed(agent, key) && (key !== 'graph' || (allowed(agent, 'mail') && allowed(agent, 'calendar')));
      };
      return /** @type {any} */ (Object.fromEntries(Object.entries(api).filter(([key]) => permitted(key)).map(([key, methods]) =>
        [key, Object.fromEntries(Object.entries(methods).map(([name, fn]) => [name, typeof fn !== 'function' ? fn : (...args) => {
          if (!permitted(key)) throw new Error('Accès retiré à cet agent.');
          return fn.apply(methods, args);
        }]))])));
    }
    const shared = {
      memory: memoryCapability(getState, projectNotes, projectId, readable),
      inbox: inboxCapability(getState, readable, enqueue),
      journal: journalCapability(getState, readable),
    };
    const context = workContext(project, requestedModule);
    // Mail, calendar and graph exist only in the assistant, once an account is connected.
    if (context === 'assistant') return restrict({ ...shared, ...(assistant?.forProject?.(projectId) ?? assistant)?.capabilities(enqueue) });
    if (context === 'communication') return restrict(communication ? { ...shared, posts: postsCapability({ getState, projectId, ...communication(), agent: agentId }) } : shared);
    if (context !== 'dev') return restrict(shared);
    return restrict({ ...shared, github: githubCapability({ enqueue, now, repoFor(id) {
      const { project, agent } = scope();
      workContext(project, 'dev');
      const repo = scopedRepos(project, agent).find(repo => repo.id === id && repo.path);
      if (!repo) throw new Error('Dépôt inaccessible à cet agent.');
      return repo;
    } }) });
  };
}
