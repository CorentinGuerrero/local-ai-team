import { workContext } from '../project-modules.mjs';
import { githubCapability } from './github.mjs';
import { inboxCapability, inboxKinds, pendingItem } from './inbox.mjs';
import { journalCapability } from './journal.mjs';
import { memoryCapability } from './memory.mjs';
import { postsCapability } from './posts.mjs';

/** @param {import('../types.mjs').ServiceContext} services */
export function createCapabilities({ getState, commit, now, required, scopedRepos, projectNotes, notify, assistant = undefined, communication = undefined }) {
  /** @returns {import('./capabilities.js').Capabilities} */
  // direct: the call answers the person live in a discussion, so an event they ask for is created without the inbox.
  return function capabilitiesFor(projectId, agentId, requestedModule = undefined, { direct = false } = {}) {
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
      const { project } = scope();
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
    const shared = {
      memory: memoryCapability(getState, projectNotes, projectId, readable),
      inbox: inboxCapability(getState, readable, enqueue),
      journal: journalCapability(getState, readable),
    };
    const context = workContext(project, requestedModule);
    // Mail, calendar and graph exist only in the assistant, once an account is connected.
    if (context === 'assistant') return { ...shared, ...(assistant?.forProject?.(projectId) ?? assistant)?.capabilities(enqueue, { direct }) };
    if (context === 'communication') return communication ? { ...shared, posts: postsCapability({ getState, projectId, ...communication() }) } : shared;
    if (context !== 'dev') return shared;
    return { ...shared, github: githubCapability({ enqueue, now, repoFor(id) {
      const { project, agent } = scope();
      workContext(project, 'dev');
      const repo = scopedRepos(project, agent).find(repo => repo.id === id && repo.path);
      if (!repo) throw new Error('Dépôt inaccessible à cet agent.');
      return repo;
    } }) };
  };
}
