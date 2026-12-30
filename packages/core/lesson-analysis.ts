import { isMerged } from '../development/delivery.js';

export const activeLesson = (lesson: import('./types.js').Lesson) => lesson.status === 'accepted' && !lesson.replacedBy;

export const words = (text: string) => new Set(text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').match(/[\p{L}\p{N}]+/gu) || []);
const negations = ['ne', 'n', 'pas', 'jamais', 'not', 'never'];
const fillers = new Set(('le la les l un une des de du d au aux et ou en dans sur pour par avec sans que qui quand lorsque si ce cet cette ces il elle on est sont etre y '
  + 'faut falloir doit devrait ajouter ajoute ajoutez manque manquent prevoir the an of to in on for and or is are when add missing should').split(' '));
export function remarkTerms(text: string) {
  const tokens = words(text);
  const content = new Set([...tokens].filter(word => !fillers.has(word)).map(word => word.length > 4 ? word.replace(/(?:ements?|ations?|ees?|ent|er|es|e|s)$/, '') : word));
  return { normalized: text.trim().toLowerCase(), tokens, content, negative: negations.some(word => tokens.has(word)) };
}
type Terms = ReturnType<typeof remarkTerms>;
function share(left: Set<string>, right: Set<string>) {
  let shared = 0;
  for (const word of left) if (right.has(word)) shared++;
  return 2 * shared / (left.size + right.size);
}
export function similar(a: Terms, b: Terms) {
  if (a.normalized === b.normalized) return true;
  return a.negative === b.negative && Math.min(a.tokens.size, b.tokens.size) >= 4 && share(a.tokens, b.tokens) >= 0.8;
}
// Reviewers rarely repeat their words: remarks are compared on content words only, without their endings.
export function sameRemark(a: Terms, b: Terms) {
  return similar(a, b) || (a.negative === b.negative && Math.min(a.content.size, b.content.size) >= 3 && share(a.content, b.content) >= 0.7);
}

const duplicateCache = new Map();

export function lessonDuplicates(lessons: import('./types.js').Lesson[]) {
  const projects = new Map<string, typeof lessons>();
  for (const lesson of lessons) {
    if (lesson.status === 'dismissed' || lesson.replacedBy) continue;
    const group = projects.get(lesson.project) ?? [];
    group.push(lesson);
    projects.set(lesson.project, group);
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

export function lessonOutcomes(tasks: import('./types.js').Task[]) {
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
    for (const { id, status, caught } of task.memoryUse || []) {
      if (!results.has(id)) results.set(id, { pertinent: outcomeCounts(), recent: outcomeCounts() });
      const use = results.get(id).use ??= { followed: 0, caught: 0 };
      use[status === 'missed' || caught ? 'caught' : 'followed']++;
    }
  }
  return results;
}

const outcomeCounts = () => ({ transmissions: 0, firstPass: 0, corrections: 0 });

export function requestedCorrections(task: import('./types.js').Task) {
  return task.correctionsRequested ?? (task.review?.verdict === 'changes' || task.feedback?.verdict === 'changes' ||
    // Failed tests log the same event, even when the review approved the change.
    (task.review?.verdict !== 'ready' && task.events?.some((event: { label: string }) => event.label === 'Corrections demandées')));
}

export function relateLessons(lessons: import('./types.js').Lesson[], keeper: import('./types.js').Lesson | undefined, other: import('./types.js').Lesson | undefined, relation: string, date: string) {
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

// Undoes a merge or a replacement. The lesson waits for validation again before reaching the agents.
export function restoreLesson(lesson: import('./types.js').Lesson) {
  if (!lesson?.replacedBy) throw new Error('Cette leçon n’est ni fusionnée ni remplacée.');
  delete lesson.replacedBy;
  delete lesson.review;
  lesson.status = 'pending';
}
