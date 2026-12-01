import { isMerged } from './delivery.mjs';

/** @param {import('./types.mjs').Lesson} lesson */
export const activeLesson = lesson => lesson.status === 'accepted' && !lesson.replacedBy;

export const words = text => new Set(text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').match(/[\p{L}\p{N}]+/gu) || []);
export function remarkTerms(text) {
  return { normalized: text.trim().toLowerCase(), tokens: words(text) };
}
export function similar(a, b) {
  if (a.normalized === b.normalized) return true;
  if (Math.min(a.tokens.size, b.tokens.size) < 4) return false;
  let shared = 0;
  for (const word of a.tokens) if (b.tokens.has(word)) shared++;
  return 2 * shared / (a.tokens.size + b.tokens.size) >= 0.8;
}

const duplicateCache = new Map();
/** @param {import('./types.mjs').Lesson[]} lessons */
export function lessonDuplicates(lessons) {
  const projects = new Map();
  for (const lesson of lessons) {
    if (lesson.status === 'dismissed' || lesson.replacedBy) continue;
    if (!projects.has(lesson.project)) projects.set(lesson.project, []);
    projects.get(lesson.project).push(lesson);
  }
  for (const project of duplicateCache.keys()) {
    if (!projects.has(project)) duplicateCache.delete(project);
  }
  return [...projects].flatMap(([project, candidates]) => {
    // Commits clone state, so use the fields that affect pair matching.
    const key = JSON.stringify(candidates.map(({ id, repo, text }) => [id, repo, text]));
    const cached = duplicateCache.get(project);
    if (cached?.key === key) return cached.pairs;
    const terms = candidates.map(lesson => remarkTerms(lesson.text));
    const pairs = [];
    for (const [index, left] of candidates.entries()) {
      for (let j = index + 1; j < candidates.length; j++) {
        const right = candidates[j];
        if ((!left.repo || !right.repo || left.repo === right.repo) && similar(terms[index], terms[j])) {
          pairs.push([left.id, right.id]);
        }
      }
    }
    duplicateCache.set(project, { key, pairs });
    return pairs;
  });
}

/** @param {import('./types.mjs').Task[]} tasks */
export function lessonOutcomes(tasks) {
  const results = new Map();
  for (const task of tasks) {
    if (task.confidential) continue;
    const corrections = requestedCorrections(task);
    const firstPass = (task.attempt ?? 1) === 1 && !corrections && !task.autoFixUsed && !task.fixRounds &&
      !task.reviewRequests && !task.githubRepair?.attempted && (isMerged(task) || task.automatic?.stage === 'merged');
    const traces = new Map();
    for (const { id, matched } of task.memoryUsed?.lessons || []) {
      if (id) traces.set(id, Boolean(traces.get(id) || matched));
    }
    for (const [id, matched] of traces) {
      if (!results.has(id)) results.set(id, { pertinent: outcomeCounts(), recent: outcomeCounts() });
      const counts = results.get(id)[matched ? 'pertinent' : 'recent'];
      counts.transmissions++;
      counts.firstPass += Number(Boolean(firstPass));
      counts.corrections += Number(Boolean(corrections));
    }
  }
  return results;
}

const outcomeCounts = () => ({ transmissions: 0, firstPass: 0, corrections: 0 });

/** @param {import('./types.mjs').Task} task */
export function requestedCorrections(task) {
  return task.correctionsRequested ?? (task.review?.verdict === 'changes' || task.feedback?.verdict === 'changes' ||
    task.events?.some(event => event.label === 'Corrections demandées'));
}


/** @param {import('./types.mjs').Lesson[]} lessons
 * @param {import('./types.mjs').Lesson | undefined} keeper
 * @param {import('./types.mjs').Lesson | undefined} other
 */
export function relateLessons(lessons, keeper, other, relation, date) {
  if (!['replace', 'contradict', 'merge'].includes(relation)) throw new Error('Relation invalide.');
  if (!keeper || !other || keeper.id === other.id || keeper.replacedBy || other.replacedBy || keeper.project !== other.project) {
    throw new Error('Choisis deux leçons distinctes et encore actives.');
  }
  if (relation === 'merge') {
    if (keeper.status === 'dismissed' || other.status === 'dismissed' ||
        (keeper.repo && other.repo && keeper.repo !== other.repo) ||
        !similar(remarkTerms(keeper.text), remarkTerms(other.text))) {
      throw new Error('Ces leçons ne sont pas des quasi-doublons.');
    }
    if (other.status === 'accepted' && !activeLesson(keeper)) throw new Error('Conserve la leçon déjà validée.');
    if (other.decision && !keeper.decision) throw new Error('Conserve la leçon qui contient la fiche de décision.');
    keeper.missions = [...new Set([...(keeper.missions || []), ...(other.missions || [])])];
    if (keeper.repo === other.repo) {
      keeper.files = [...new Set([...(keeper.files || []), ...(other.files || [])])].slice(0, 8);
    } else if (keeper.repo) {
      delete keeper.repo;
      keeper.files = other.files;
      delete keeper.review;
    }

    keeper.contradicts = (keeper.contradicts || []).filter(link => link.id !== other.id);
    for (const peer of lessons) {
      if (peer.project !== keeper.project || peer.id === keeper.id || peer.id === other.id) continue;
      const link = peer.contradicts?.find(link => link.id === other.id) || other.contradicts?.find(link => link.id === peer.id);
      if (!link) continue;
      peer.contradicts = (peer.contradicts || []).filter(link => link.id !== other.id);
      if (!peer.contradicts.some(link => link.id === keeper.id)) peer.contradicts.push({ ...link, id: keeper.id });
      if (!keeper.contradicts.some(link => link.id === peer.id)) keeper.contradicts.push({ ...link, id: peer.id });
    }
    other.replacedBy = { id: keeper.id, date, merged: true };
    return;
  }
  if (!activeLesson(keeper) || !activeLesson(other)) throw new Error('Valide les deux leçons avant de créer une relation.');
  if (relation === 'replace') {
    other.replacedBy = { id: keeper.id, date };
    return;
  }
  if (keeper.contradicts?.some(link => link.id === other.id) && other.contradicts?.some(link => link.id === keeper.id)) {
    throw new Error('Cette contradiction est déjà enregistrée.');
  }
  if (!keeper.contradicts?.some(link => link.id === other.id)) (keeper.contradicts ||= []).push({ id: other.id, date });
  if (!other.contradicts?.some(link => link.id === keeper.id)) (other.contradicts ||= []).push({ id: keeper.id, date });
}
