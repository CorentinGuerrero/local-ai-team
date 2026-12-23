import type { Assistant } from '../../../../packages/assistant/assistant.js';
import type { ActionContext, ActionHandler, Agent, InboxEntry, Project, Services } from '../../../../packages/core/types.js';
import { asError } from '../../../../packages/core/errors.js';
import { randomUUID } from 'node:crypto';
import { moduleEnabled } from '../../../../packages/core/project-modules.js';
import { finalText } from '../../../../packages/communication/communication.js';
import { ensureBrand } from '../../../../packages/communication/brand.js';
import { designDeck } from '../../../../packages/communication/slides.js';
import { deckText } from '../../../../packages/visuals/deck.js';

export function documentActions({ assistantFor, getState, commit, now, belongs, decision, design = designDeck, brandOf = ensureBrand }: Pick<Services, 'getState' | 'commit' | 'now' | 'belongs'> & { assistantFor: (id: string) => Assistant; decision: ActionHandler; design?: typeof designDeck; brandOf?: typeof ensureBrand }) {
  function check(project: Project, agent: Agent, module: string | undefined) {
    if (!agent?.capabilities?.includes('documents') || !moduleEnabled(project, module!))
      throw new Error('Active le profil et l’accès Docs et Slides de cet agent.');
    const service = assistantFor(project.id);
    if (!service.documentsEnabled()) throw new Error('Connecte Docs et Slides dans Comptes.');
    return service;
  }
  return {
    connectDocuments({ projectId, reply }: ActionContext) {
      return reply(200, { url: assistantFor(projectId).startGoogle(true) });
    },
    disconnectDocuments({ projectId }: ActionContext) { assistantFor(projectId).forgetDocuments(); },
    proposeDocument({ input, project, projectId, id, reply }: ActionContext) {
      const state = getState();
      const original = belongs(state.inbox, id, projectId);
      if (!original || original.status !== 'accepted' || original.confidential || original.kind === 'google.file' ||
        !['doc','slides'].includes(input.format)) throw new Error('Choisis un contenu retenu non confidentiel.');
      const post = original.campaign || original.post ? belongs(state.posts, input.post || original.post, projectId) : null;
      if ((original.campaign || original.post) && (!post || post.inbox !== id || !['kept','published'].includes(post.status)))
        throw new Error('Choisis une pièce retenue.');
      const agent = post?.agent || original.agent;
      const module = original.module || 'dev';
      const author = belongs(state.agents, agent, projectId)!;
      check(project, author, module);
      const fileTitle = (post?.title || original.title).slice(0,160);
      const item: InboxEntry = { id: randomUUID(), date: now(), project: projectId, agent, module, kind:'google.file', status:'pending',
        title: 'Créer dans Google ' + (input.format === 'doc' ? 'Docs' : 'Slides') + ' · ' + fileTitle,
        text: post ? finalText(post) : original.text, fileTitle, format: input.format };
      const propose = (changes: Record<string, any>) => {
        Object.assign(item, changes);
        commit(next => next.inbox.unshift(item));
        return reply(200, { id:item.id });
      };
      if (input.format === 'doc') return propose({});
      // Slides are designed before the validation, which then shows exactly what will be created.
      const existing = post ? post.deckText === item.text && post.deck : original.deck;
      const ready = existing ? Promise.resolve(existing)
        : brandOf({ project, agent: author, commit }).then(branded => design({ agent: author, project: branded, title: fileTitle, text: item.text }));
      return ready.then(deck => propose({ deck, text: deckText(deck) }));
    },
    /** The slides of a discussion go through the same validation as the others. */
    proposeSlides({ project, projectId, id, reply }: ActionContext) {
      const state = getState();
      const run = belongs(state.runs, id, projectId);
      if (!run?.discussion?.deck) throw new Error('Slides introuvables.');
      const module = run.module || 'communication';
      check(project, belongs(state.agents, run.agent, projectId)!, module);
      const { deck } = run.discussion;
      const fileTitle = (deck.slides[0].title || run.title).slice(0, 160);
      const item: InboxEntry = { id: randomUUID(), date: now(), project: projectId, agent: run.agent, module, kind: 'google.file', status: 'pending',
        title: 'Créer dans Google Slides · ' + fileTitle, text: deckText(deck), fileTitle, format: 'slides', deck };
      commit(next => next.inbox.unshift(item));
      return reply(200, { id: item.id });
    },
    async decision(ctx: ActionContext) {
      const { project, projectId, id, input } = ctx;
      const state = getState();
      const item = belongs(state.inbox, id, projectId);
      if (item?.kind !== 'google.file') return decision(ctx);
      if (item.status !== 'pending') throw new Error('Cette demande a déjà été traitée.');
      if (input.status !== 'accepted') return decision(ctx);
      const service = check(project, belongs(state.agents, item.agent, projectId)!, item.module);
      const update = (changes: Record<string, any>) => commit(next => Object.assign(belongs(next.inbox, id, projectId)!, changes));
      update({ status:'accepted', exportState:'sending' });
      try {
        const url = await service.exportDocument({ format:item.format, title:item.fileTitle, text:item.text,
          deck:item.deck, brand:project.brand, name:project.name });
        update({ exportState:'done', fileUrl:url });
      } catch (caught) {
        const error = asError(caught);
        update({ exportState:'failed', fileUrl:error.url, exportError:error.message });
        throw error;
      }
    },
  };
}
