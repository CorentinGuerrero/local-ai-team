import type { Communication } from '../communication/communication.js';
import type { Services } from '../core/types.js';
import { aiTics, finalText, postFormats } from '../communication/communication.js';

/**
 * Drafts of the Communication module. Reading is free; a new draft goes through the same review as the
 * others. Nothing here publishes.
 */
export function postsCapability({ getState, projectId, agent, create, voiceExamples }: { getState: Services['getState']; projectId: string; agent: string; create: Communication['create']; voiceExamples: Communication['voiceExamples'] }): import('./capabilities.js').PostsCapability {
  const project = () => getState().projects.find(item => item.id === projectId);
  return {
    formats: () => ({ ...postFormats }),
    list({ status } = {}) {
      return getState().posts.filter(post => post.project === projectId && (!status || post.status === status)).slice(0, 50)
        .map(post => ({ id: post.id, format: post.format, status: post.status, title: post.title || post.idea || post.source?.title || '', date: post.date, text: finalText(post).slice(0, 2000) }));
    },
    examples: format => voiceExamples(projectId, format!),
    check: text => aiTics(text),
    proposeDraft({ format, idea }) {
      if (!String(idea || '').trim()) throw new Error('Décris le sujet du brouillon.');
      return { id: create(project()!, { agent, format, idea: String(idea).slice(0, 4000), source: { kind: 'agent' } }) };
    },
  };
}
