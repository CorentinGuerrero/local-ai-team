import type { ActionContext, Services } from '../../../../packages/core/types.js';
import { randomUUID } from 'node:crypto';
import { renameSync, writeFileSync } from 'node:fs';
import { lessonPaths, parseSharedMemory, sharedMemoryPath } from '../../../../packages/core/project-memory.js';
import { relateLessons, restoreLesson } from '../../../../packages/core/lesson-analysis.js';
import { draftContext, withContext } from '../../../../packages/agents/project-context.js';
import { sourcesFor } from '../../../../packages/communication/sources.js';
import { localGit, validPath } from '../../../../packages/development/git.js';

export function memoryActions({ clean, required, commit, belongs, getState, now, memoryPath, projectNotes, addJournal, reviewLessons, scopedRepos }: Pick<Services, 'clean' | 'required' | 'commit' | 'belongs' | 'getState' | 'now' | 'memoryPath' | 'projectNotes' | 'addJournal' | 'reviewLessons' | 'scopedRepos'>) {
  const writeNotes = (projectId: string, text: string) => {
    const file = memoryPath(projectId);
    writeFileSync(file + '.tmp', text + '\n', { mode: 0o600 });
    renameSync(file + '.tmp', file);
  };
  return {
    lesson({ input, projectId, id }: ActionContext) {
      if (!['accepted', 'dismissed'].includes(input.status)) throw new Error('Décision invalide.');
      commit(next => {
        const lesson = belongs(next.lessons, id, projectId);
        if (!lesson || lesson.replacedBy) throw new Error('Leçon introuvable ou remplacée.');
        const text = clean(input.text, Math.max(lesson.text.length, lesson.decision ? 1200 : 300)) || lesson.text;
        Object.assign(lesson, { status: input.status, text, decided: now() });
        delete lesson.review;
        // Lessons proposed before files were recorded still get the paths their text names.
        const files = [...new Set([...(lesson.files || []), ...lessonPaths(text)])].slice(0, 8);
        if (files.length) lesson.files = files;
        if (input.status === 'accepted') addJournal(next, projectId, { kind: 'lesson', title: 'Leçon retenue', detail: text });
      });
    },
    lessonRelate({ input, projectId, id }: ActionContext) {
      commit(next => {
        const keeper = belongs(next.lessons, id, projectId)!;
        const other = belongs(next.lessons, input.target, projectId)!;
        relateLessons(next.lessons, keeper, other, input.relation, now());
        addJournal(next, projectId, { kind: 'lesson',
          title: { merge: 'Leçons fusionnées', replace: 'Leçon remplacée', contradict: 'Contradiction entre leçons' }[input.relation as 'merge' | 'replace' | 'contradict'],
          detail: keeper.text + ' · ' + other.text });
      });
    },
    lessonRestore({ projectId, id }: ActionContext) {
      commit(next => {
        const lesson = belongs(next.lessons, id, projectId)!;
        restoreLesson(lesson);
        addJournal(next, projectId, { kind: 'lesson', title: 'Leçon rétablie, à valider', detail: lesson.text });
      });
    },
    // Confirms a stale lesson: its files are compared again from now on.
    lessonConfirm({ projectId, id }: ActionContext) {
      commit(next => {
        const lesson = belongs(next.lessons, id, projectId);
        if (!lesson?.review?.stale || lesson.replacedBy) throw new Error('Cette leçon n’est pas à revalider.');
        lesson.decided = now();
        delete lesson.review;
        addJournal(next, projectId, { kind: 'lesson', title: 'Leçon confirmée', detail: lesson.text, repo: lesson.repo });
      });
    },
    async lessonReview({ projectId }: ActionContext) {
      await reviewLessons(projectId, { force: true });
    },
    // A lesson proposed from an agent session outside Local AI Team waits for validation like the others.
    lessonPropose({ input, projectId }: ActionContext) {
      const text = required(input.text, 'La leçon', 300);
      const repo = clean(input.repo, 120);
      commit(next => {
        const known = next.lessons.some(item => item.project === projectId && item.status !== 'dismissed' &&
          item.text.toLowerCase().replace(/\s+/g, ' ').trim() === text.toLowerCase().replace(/\s+/g, ' ').trim());
        if (known) throw new Error('Cette leçon est déjà connue.');
        const target = next.repos.find(item => item.project === projectId && [item.id, item.name].includes(repo));
        const files = [...new Set([...lessonPaths(text), ...(Array.isArray(input.files) ? input.files.map(file => clean(file, 300)).filter(validPath) : [])])].slice(0, 8);
        next.lessons.unshift({ id: randomUUID(), project: projectId, text, status: 'pending', date: now(),
          origin: clean(input.origin, 120) || 'Session d’agent (MCP)', ...(target ? { repo: target.id } : {}), ...(files.length ? { files } : {}) });
      });
    },
    // Reads the shared memory versioned at HEAD of a repository. Lessons arrive pending; notes only
    // fill empty notes, so nothing the person wrote is overwritten.
    async memoryImport({ input, projectId, reply }: ActionContext) {
      const repo = belongs(getState().repos, input.repo, projectId);
      if (!repo?.path) throw new Error('Choisis un dépôt cloné sur cette machine.');
      const text = await localGit(repo.path, ['show', 'HEAD:' + sharedMemoryPath], { maxBytes: 200_000 })
        .catch(() => { throw new Error('Aucun fichier ' + sharedMemoryPath + ' au dernier commit de ' + repo.name + '.'); });
      const shared = parseSharedMemory(text);
      const key = (value: string) => value.toLowerCase().replace(/\s+/g, ' ').trim();
      const local = projectNotes(projectId).trim();
      const notes = !shared.notes ? 'absent' : !local ? 'imported' : key(local).includes(key(shared.notes)) ? 'identical' : 'kept';
      let added = 0;
      commit(next => {
        const known = new Set(next.lessons.filter(item => item.project === projectId).map(item => key(item.text)));
        for (const lesson of shared.lessons) {
          if (known.has(key(lesson.text))) continue;
          known.add(key(lesson.text));
          const target = next.repos.find(item => item.project === projectId && item.name === lesson.repo);
          const files = lessonPaths(lesson.text).slice(0, 8);
          next.lessons.unshift({ id: randomUUID(), project: projectId, text: lesson.text, status: 'pending', date: now(), origin: 'Import · ' + repo.name,
            ...(target ? { repo: target.id } : {}), ...(files.length ? { files } : {}) });
          added++;
        }
        addJournal(next, projectId, { kind: 'lesson', title: 'Mémoire importée depuis ' + repo.name, repo: repo.id,
          detail: added + ' leçon(s) à valider' + (notes === 'imported' ? ', notes importées' : '') });
      });
      if (notes === 'imported') {
        const file = memoryPath(projectId);
        writeFileSync(file + '.tmp', shared.notes.slice(0, 24_000) + '\n', { mode: 0o600 });
        renameSync(file + '.tmp', file);
      }
      return reply(200, { added, notes, message: added + ' leçon(s) à valider. ' + ({ absent: 'Le fichier ne contient pas de notes.', imported: 'Notes importées.',
        identical: 'Les notes sont déjà à jour.', kept: 'Tes notes diffèrent du fichier et restent inchangées.' })[notes] });
    },
    lessonAdd({ input, project, projectId, id }: ActionContext) {
      const text = required(input.text, 'La leçon', 300);
      commit(next => {
        const files = [...new Set(lessonPaths(text))].slice(0, 8);
        next.lessons.unshift({ id: randomUUID(), project: projectId, text, status: 'accepted', date: now(), decided: now(), manual: true, ...(files.length ? { files } : {}) });
        addJournal(next, projectId, { kind: 'lesson', title: 'Leçon ajoutée', detail: text });
      });
    },
    memory({ input, projectId }: ActionContext) {
      writeNotes(projectId, clean(input.text, 24_000));
    },
    /** Reads the sources and returns a sheet to review: nothing is remembered yet. */
    async contextDraft({ input, project, projectId, reply }: ActionContext) {
      const agent = belongs(getState().agents, input.agent, projectId);
      if (!agent) throw new Error('Choisis un agent pour l’analyse.');
      const about = clean(input.about, 6000);
      const sources = sourcesFor(input);
      if (!about && !sources) throw new Error('Donne au moins un site, un dépôt ou une explication.');
      // The inputs are kept even if the analysis fails, to start again from them.
      commit(next => { next.projects.find(item => item.id === projectId)!.context = { about, sources, agent: agent.id }; });
      return reply(200, await draftContext({ project, agent, repos: scopedRepos(project, agent), about, sources, notes: projectNotes(projectId) }));
    },
    contextSave({ input, projectId }: ActionContext) {
      const text = withContext(projectNotes(projectId), required(input.text, 'La fiche', 6000));
      if (text.length > 24_000) throw new Error('Les notes dépassent 24 000 caractères. Raccourcis-les dans Mémoire.');
      writeNotes(projectId, text);
      commit(next => {
        const project = next.projects.find(item => item.id === projectId)!;
        project.context = { ...project.context, saved: now() };
        addJournal(next, projectId, { kind: 'decision', title: 'Contexte du projet mis à jour' });
      });
    },
  };
}
