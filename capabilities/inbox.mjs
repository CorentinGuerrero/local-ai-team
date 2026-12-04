import { randomUUID } from 'node:crypto';

export const inboxKinds = {
  dev: ['analysis', 'proposal', 'github.issue'],
  assistant: ['analysis', 'proposal', 'graph.link', 'calendar.event'],
  communication: ['analysis', 'proposal', 'post.draft'],
};

/**
 * @param {import('./capabilities.js').InboxItem['kind']} kind
 * @param {import('./capabilities.js').ProposalInput} proposal
 */
export function pendingItem(project, agent, date, module, kind, proposal) {
  const { title, text } = proposal;
  return { id: randomUUID(), project, agent, date, module, kind, title, text, status: /** @type {const} */ ('pending') };
}

/** @returns {import('./capabilities.js').SharedCapabilities['inbox']} */
export function inboxCapability(getState, readable, enqueue) {
  return {
    list() {
      return getState().inbox.filter(readable()).map(({ id, project, date, module, kind, status, title, text }) =>
        ({ id, project, date, module: module ?? 'dev', kind: kind ?? 'analysis', status, title, text }));
    },
    propose(input) { return enqueue('proposal', input); },
  };
}
