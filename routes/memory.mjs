import { randomUUID } from 'node:crypto';
import { renameSync, writeFileSync } from 'node:fs';
import { activeLesson, lessonDuplicates, lessonPaths, parseSharedMemory, sharedMemoryPath } from '../project-memory.mjs';
import { localGit, validPath } from '../git.mjs';

export function memoryActions({ clean, required, commit, belongs, getState, now, memoryPath, projectNotes, addJournal, reviewLessons }) {
  return {
    lesson({ input, projectId, id }) {
      if (!['accepted', 'dismissed'].includes(input.status)) throw new Error('Décision invalide.');
      commit(next => {
        const lesson = belongs(next.lessons, id, projectId);
        if (!lesson || lesson.replacedBy) throw new Error('Leçon introuvable ou remplacée.');
        const text = clean(input.text, lesson.decision ? 1200 : 300) || lesson.text;
        Object.assign(lesson, { status: input.status, text, decided: now() });
        delete lesson.review;
        // Lessons proposed before files were recorded still get the paths their text names.
        const files = [...new Set([...(lesson.files || []), ...lessonPaths(text)])].slice(0, 8);
        if (files.length) lesson.files = files;
        if (input.status === 'accepted') addJournal(next, projectId, { kind: 'lesson', title: 'Leçon retenue', detail: text });
      });
    },
    lessonRelate({ input, projectId, id }) {
      if (!['replace', 'contradict', 'merge'].includes(input.relation)) throw new Error('Relation invalide.');
      commit(next => {
        const keeper = belongs(next.lessons, id, projectId);
        const other = belongs(next.lessons, input.target, projectId);
        if (!keeper || !other || keeper === other || keeper.replacedBy || other.replacedBy) {
          throw new Error('Choisis deux leçons distinctes et encore actives.');
        }
        const date = now();
        if (input.relation === 'merge') {
          if (!lessonDuplicates([keeper, other]).length) throw new Error('Ces leçons ne sont pas des quasi-doublons.');
          if (other.status === 'accepted' && !activeLesson(keeper)) throw new Error('Conserve la leçon déjà validée.');
          if (other.decision && !keeper.decision) throw new Error('Conserve la leçon qui contient la fiche de décision.');
          keeper.missions = [...new Set([...(keeper.missions || []), ...(other.missions || [])])];
          if (keeper.repo === other.repo) {
            keeper.files = [...new Set([...(keeper.files || []), ...(other.files || [])])].slice(0, 8);
          }
          other.replacedBy = { id: keeper.id, date, merged: true };
        } else {
          if (!activeLesson(keeper) || !activeLesson(other)) throw new Error('Valide les deux leçons avant de créer une relation.');
          if (input.relation === 'replace') other.replacedBy = { id: keeper.id, date };
          else {
            for (const [from, to] of [[keeper, other], [other, keeper]]) {
              if (!from.contradicts?.some(link => link.id === to.id)) (from.contradicts ||= []).push({ id: to.id, date });
            }
          }
        }
        addJournal(next, projectId, { kind: 'lesson',
          title: { merge: 'Leçons fusionnées', replace: 'Leçon remplacée', contradict: 'Contradiction entre leçons' }[input.relation],
          detail: keeper.text + ' · ' + other.text });
      });
    },
    // Confirms a stale lesson: its files are compared again from now on.
    lessonConfirm({ projectId, id }) {
      commit(next => {
        const lesson = belongs(next.lessons, id, projectId);
        if (!lesson?.review?.stale || lesson.replacedBy) throw new Error('Cette leçon n’est pas à revalider.');
        lesson.decided = now();
        delete lesson.review;
        addJournal(next, projectId, { kind: 'lesson', title: 'Leçon confirmée', detail: lesson.text, repo: lesson.repo });
      });
    },
    async lessonReview({ projectId }) {
      await reviewLessons(projectId, { force: true });
    },
    // A lesson proposed from an agent session outside Local AI Team waits for validation like the others.
    lessonPropose({ input, projectId }) {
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
    async memoryImport({ input, projectId, reply }) {
      const repo = belongs(getState().repos, input.repo, projectId);
      if (!repo?.path) throw new Error('Choisis un dépôt cloné sur cette machine.');
      const text = await localGit(repo.path, ['show', 'HEAD:' + sharedMemoryPath], { maxBytes: 200_000 })
        .catch(() => { throw new Error('Aucun fichier ' + sharedMemoryPath + ' au dernier commit de ' + repo.name + '.'); });
      const shared = parseSharedMemory(text);
      const key = value => value.toLowerCase().replace(/\s+/g, ' ').trim();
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
    lessonAdd({ input, project, projectId, id }) {
      const text = required(input.text, 'La leçon', 300);
      commit(next => {
        const files = [...new Set(lessonPaths(text))].slice(0, 8);
        next.lessons.unshift({ id: randomUUID(), project: projectId, text, status: 'accepted', date: now(), decided: now(), manual: true, ...(files.length ? { files } : {}) });
        addJournal(next, projectId, { kind: 'lesson', title: 'Leçon ajoutée', detail: text });
      });
    },
    memory({ input, projectId }) {
      const file = memoryPath(projectId);
      writeFileSync(file + '.tmp', clean(input.text, 24_000) + '\n', { mode: 0o600 });
      renameSync(file + '.tmp', file);
    },
  };
}
