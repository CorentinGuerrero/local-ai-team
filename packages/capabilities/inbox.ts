import { randomUUID } from 'node:crypto';

export const inboxKinds = {
  dev: ['analysis', 'proposal', 'github.issue'],
  assistant: ['analysis', 'proposal', 'graph.link', 'calendar.event'],
  communication: ['analysis', 'proposal', 'post.draft'],
};

export function pendingItem(project, agent, date, module, kind: import('./capabilities.js').InboxItem['kind'], proposal: import('./capabilities.js').ProposalInput) {
  const { title, text } = proposal;
  return { id: randomUUID(), project, agent, date, module, kind, title, text, status:  (('pending') as const) };
}

export function inboxCapability(getState, readable, enqueue): import('./capabilities.js').SharedCapabilities['inbox'] {
  return {
    list() {
      return getState().inbox.filter(readable()).map(({ id, project, date, module, kind, status, title, text }) =>
        ({ id, project, date, module: module ?? 'dev', kind: kind ?? 'analysis', status, title, text }));
    },
    propose(input) { return enqueue('proposal', input); },
  };
}
