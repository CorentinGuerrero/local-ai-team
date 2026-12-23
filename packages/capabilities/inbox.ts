import type { Enqueue, Services, WorkContext } from '../core/types.js';
import { randomUUID } from 'node:crypto';

/** Test of what the agent may read, built from its current rights. */
export type Readable = () => (item: { project: string; repo?: string; [key: string]: any }) => boolean;

export const inboxKinds = {
  dev: ['analysis', 'proposal', 'github.issue'],
  assistant: ['analysis', 'proposal', 'graph.link', 'calendar.event'],
  communication: ['analysis', 'proposal', 'post.draft'],
};

export function pendingItem(project: string, agent: string, date: string, module: WorkContext, kind: import('./capabilities.js').InboxItem['kind'], proposal: import('./capabilities.js').ProposalInput) {
  const { title, text } = proposal;
  return { id: randomUUID(), project, agent, date, module, kind, title, text, status: 'pending' as const };
}

export function inboxCapability(getState: Services['getState'], readable: Readable, enqueue: Enqueue): import('./capabilities.js').SharedCapabilities['inbox'] {
  return {
    list() {
      return getState().inbox.filter(readable()).map(({ id, project, date, module, kind, status, title, text }) =>
        ({ id, project, date, module: module ?? 'dev', kind: (kind ?? 'analysis') as import('./capabilities.js').InboxItem['kind'], status, title, text }));
    },
    propose(input) { return enqueue('proposal', input); },
  };
}
