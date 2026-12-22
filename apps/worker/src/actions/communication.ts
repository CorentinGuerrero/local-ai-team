import { sourcesFor, importBrand } from '../../../../packages/communication/sources.js';
import { brandFrom, ensureBrand } from '../../../../packages/communication/brand.js';
import { isAssistant, moduleEnabled } from '../../../../packages/core/project-modules.js';

export function communicationActions({ communication, commit, belongs, getState, clean, required }) {
  const only = project => {
    if (!moduleEnabled(project, 'communication')) throw new Error('Active le module Communication sur ce projet.');
  };
  return {
    async importBrand({ input, reply }) { return reply(200, await importBrand(input.site)); },
    /** Saves the visual and editorial identity. In automatic mode, a given site is read at once. */
    async brand({ input, project, reply }) {
      // Slides of the product manager use it too, without the Communication module.
      if (!project || isAssistant(project)) throw new Error('Projet introuvable.');
      const brand = brandFrom(input, project.brand, clean);
      let detected;
      if (brand.mode === 'auto' && brand.site) {
        detected = await importBrand(brand.site).catch(error => { throw new Error('Site non exploitable : ' + error.message + ' Retire-le pour laisser l’agent choisir, ou personnalise la charte.'); });
      }
      commit(next => { next.projects.find(item => item.id === project.id).brand = brand; });
      if (detected) await ensureBrand({ project: { ...project, brand }, commit, load: async () => detected,
        agent: getState().agents.find(agent => agent.project === project.id) });
      return reply(200, { ok: true });
    },
    campaign({ input, project, reply }) {
      only(project);
      const original = getState().posts.find(p => p.project === project.id && p.id === input.id);
      const idea = required(input.idea, 'Le message commun', 4000);
      const id = communication.campaign(project, { idea, source: original?.source || { kind: 'idea' },
        sources: sourcesFor(input), agent: clean(input.agent) || undefined, formats: input.formats, visual: input.visual });
      return reply(200, { id });
    },
    async postSlides({ input, project, reply }) {
      only(project);
      await communication.design(project, clean(input.id), clean(input.instruction, 500), input.illustrated === true);
      return reply(200, { ok: true });
    },
    removeVisual({ input, project }) { only(project); communication.removeVisual(project.id, clean(input.id)); },
    postIdea({ input, project, reply }) {
      only(project);
      const id = communication.create(project, { format: input.format, idea: required(input.idea, 'L’idée', 4000), source: { kind: 'idea' },
        sources: sourcesFor(input), agent: clean(input.agent) || undefined });
      return reply(200, { id });
    },
    postEdit({ input, project }) {
      only(project);
      communication.edit(project.id, { id: clean(input.id), hook: input.hook, text: input.text });
    },
    postKeep({ input, project }) {
      only(project);
      if (input.text !== undefined || input.hook !== undefined) communication.edit(project.id, { id: clean(input.id), hook: input.hook, text: input.text });
      communication.keep(project.id, clean(input.id));
    },
    postDismiss({ input, project }) { only(project); communication.dismiss(project.id, clean(input.id)); },
    postRetry({ input, project }) { only(project); communication.retry(project, clean(input.id)); },
    postPublished({ input, project }) {
      only(project);
      const url = clean(input.url, 500);
      if (url && !/^https:\/\/\S+$/.test(url)) throw new Error('Indique un lien https.');
      communication.published(project.id, clean(input.id), url);
    },
    async postRelease({ input, project, reply }) {
      only(project);
      return reply(200, { url: await communication.release(project.id, clean(input.id), clean(input.tag, 60)) });
    },
    /** Marks a mission as worth announcing; once its PRs are merged, drafts are prepared. */
    taskAnnounce({ input, project, projectId, id, reply }) {
      only(project);
      commit(next => {
        const task = belongs(next.tasks, id, projectId);
        if (!task || task.kind === 'pull') throw new Error('Mission introuvable.');
        task.announce = input.announce !== 'off';
      });
      const drafts = communication.announce(projectId);
      return reply(200, { drafts: drafts.length, merged: Boolean(getState().tasks.find(task => task.id === id)?.announced) });
    },
  };
}
