import type { Agent, JournalEntry, Lesson, Repo, CoreServices, State, Task } from './types.js';
import { allowed } from './project-modules.js';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { localGit, validPath } from '../development/git.js';
import { activeLesson, remarkTerms, requestedCorrections, sameRemark, words } from './lesson-analysis.js';
import { searchQuery } from './memory.js';
import { createLessonLinks, fileRemarks, pastRemarks, remarkLines, similarRemarks, type PastRemark } from './file-memory.js';

type JournalInput = Pick<JournalEntry, 'kind' | 'title'> & Partial<JournalEntry> & { attention?: boolean; path?: string };
type Source = Pick<Lesson, 'files' | 'agent' | 'origin' | 'repo' | 'missions'>;
interface Remark {
  text: string;
  repo?: string;
  terms: ReturnType<typeof remarkTerms>;
  missions: Set<string>;
  neighbors: Remark[];
}
interface MemoryServices extends Pick<CoreServices, 'getState' | 'commit' | 'belongs' | 'now' | 'memory' | 'memoryPath' | 'journalPath'> {
  localStamp(date: string): string;
  notify?: ReturnType<typeof import('./notify.js').createNotifier>;
  searchArchive?(project: string, query: string): JournalEntry[];
}

export { activeLesson, lessonDuplicates, lessonOutcomes } from './lesson-analysis.js';

// Agents share one budget for all lessons; the full record stays in the interface.
const excerpt = (text: string) => text.length > 500 ? text.slice(0, 499) + '…' : text;

function lessonContent(lesson: Lesson) {
  const { decision } = lesson;
  if (!decision) return lesson.text;
  return ['Décision · ' + lesson.text, 'Auteur · ' + decision.author, 'Date · ' + decision.date,
    decision.reason && 'Raison · ' + excerpt(decision.reason),
    decision.alternatives && 'Alternatives écartées · ' + excerpt(decision.alternatives)].filter(Boolean).join('\n');
}

function reviewRemarks(review?: Task['review']) {
  const remarks = [...(review?.comments || []).map(comment => comment.body), ...(review?.suggestions || [])];
  if (!remarks.length && review?.verdict === 'changes') {
    remarks.push(...(review.comment || '').split('\n').filter(text => words(text).size >= 4));
  }
  return remarks.map(text => String(text ?? '').trim().slice(0, 1000)).filter(Boolean);
}

function storedRemarks(task: Task) {
  return [...(task.reviewRemarks || []), ...reviewRemarks(task.review),
    ...reviewRemarks({ verdict: task.feedback?.verdict, comment: task.feedback?.review,
      comments: task.feedback?.remarksByLine, suggestions: task.feedback?.suggestions })];
}

export function rememberReview(task: Task, review: NonNullable<Task['review']>) {
  if (task.confidential) return;
  task.correctionsRequested = Boolean(review.verdict === 'changes' || requestedCorrections(task));
  const located = fileRemarks(task, review.comments);
  if (located.length) task.fileRemarks = located;
  task.reviewRemarks = [...new Set([...storedRemarks(task), ...reviewRemarks(review)])];
}

export function proposeRecurringLessons(state: State, project: string, date: string) {
  const bySource = new Map<string, Remark>();
  for (const task of state.tasks.slice().reverse()) {
    if (task.project !== project || task.confidential) continue;
    const repo = task.repos?.length === 1 ? task.repos[0] : undefined;
    for (const text of new Set(storedRemarks(task))) {
      const key = JSON.stringify([repo, text]);
      const remark = bySource.get(key) ?? { text, repo, terms: remarkTerms(text), missions: new Set<string>(), neighbors: [] };
      bySource.set(key, remark);
      // Both variants of a comparison are the same mission.
      remark.missions.add(task.comparison?.original || task.id);
    }
  }
  const remarks = [...bySource.values()];
  for (const [index, left] of remarks.entries()) {
    left.neighbors.push(left);
    for (let j = index + 1; j < remarks.length; j++) {
      const right = remarks[j];
      if (!sameRemark(left.terms, right.terms)) continue;
      left.neighbors.push(right);
      right.neighbors.push(left);
    }
  }
  // Remarks already behind a lesson, even a dismissed one, never count towards another. A lesson only covers its own repository.
  const covered = new Set<Remark>();
  for (const lesson of state.lessons) {
    if (lesson.project !== project || !lesson.recurringRemark) continue;
    const terms = remarkTerms(lesson.recurringRemark);
    for (const remark of remarks) {
      if (covered.has(remark) || (lesson.repo && lesson.repo !== remark.repo) || !sameRemark(terms, remark.terms)) continue;
      covered.add(remark);
      lesson.missions = [...new Set([...(lesson.missions || []), ...remark.missions])];
    }
  }
  while (true) {
    let best;
    for (const remark of remarks) {
      if (covered.has(remark)) continue;
      const neighbors = remark.neighbors.filter(candidate => !covered.has(candidate));
      const missions = new Set(neighbors.flatMap(candidate => [...candidate.missions]));
      if (missions.size >= 3 && (!best || missions.size > best.missions.size)) best = { remark, neighbors, missions };
    }
    if (!best) break;
    const { remark, neighbors, missions } = best;
    for (const candidate of neighbors) covered.add(candidate);
    const [{ repo }] = neighbors;

    const lesson: Lesson = { id: randomUUID(), project, date, status: 'pending', origin: 'Remarque de revue récurrente',
      text: remark.text.slice(0, 300), recurringRemark: remark.text, missions: [...missions],
      ...(repo && neighbors.every(item => item.repo === repo) ? { repo } : {}) };
    state.lessons.unshift(lesson);
  }
}

// Paths a lesson names, in backquotes or as a path with a known extension.
const pathPattern = /`([^`\s]+)`|(?<![\w/.-])((?:[\w.-]+\/)*[\w.-]+\.(?:[cm]?[jt]sx?|json|ya?ml|md|py|go|rs|java|kt|rb|php|css|html|sql|toml|sh))(?![\w/-])/g;
export function lessonPaths(text: string) {
  return [...String(text ?? '').matchAll(pathPattern)].map(match => (match[1] || match[2]).replace(/^\.\//, '').replace(/[.,;:]$/, ''))
    .filter(path => /[./]/.test(path) && !/^https?:/.test(path) && validPath(path));
}
// Shared memory file, versioned in a repository so other people can import the team's knowledge.
export const sharedMemoryPath = '.local-ai-team/memoire.md';
const oneLine = (text: unknown) => String(text ?? '').replace(/\s+/g, ' ').trim();
export function formatSharedMemory({ project, notes, lessons, repos, date }: { project: string; notes: string; lessons: Lesson[]; repos: Repo[]; date: string }) {
  const repoName = (id?: string) => repos.find(repo => repo.id === id)?.name;
  return ['# Mémoire partagée · ' + oneLine(project), '<!-- local-ai-team-memory v1 · ' + date + ' -->',
    'Exportée par Local AI Team. À l’import, les leçons attendent une validation et les notes ne remplacent que des notes vides.',
    '## Notes', '<!-- notes:start -->', String(notes ?? '').trim(), '<!-- notes:end -->',
    '## Leçons', '<!-- lessons:start -->',
    lessons.map(lesson => '- ' + oneLine(lesson.text) + (repoName(lesson.repo) ? ' <!-- repo: ' + oneLine(repoName(lesson.repo)) + ' -->' : '')).join('\n'),
    '<!-- lessons:end -->'].join('\n\n').replace(/\n{3,}/g, '\n\n') + '\n';
}
export function parseSharedMemory(text: string) {
  const source = String(text ?? '');
  if (!source.includes('<!-- local-ai-team-memory v1')) throw new Error('Ce fichier n’est pas une mémoire exportée par Local AI Team.');
  const between = (start: string, end: string) => {
    const from = source.indexOf(start);
    const to = source.indexOf(end, from + start.length);
    return from === -1 || to === -1 ? '' : source.slice(from + start.length, to).trim();
  };
  const lessons = between('<!-- lessons:start -->', '<!-- lessons:end -->').split('\n').map(line => /^\s*-\s+(.+?)(?:\s*<!-- repo: (.+?) -->)?\s*$/.exec(line))
    .filter(match => match !== null).map(([, lesson, repo]) => ({ text: lesson.trim().slice(0, 1200), repo: repo?.trim() })).filter(lesson => lesson.text);
  return { notes: between('<!-- notes:start -->', '<!-- notes:end -->'), lessons };
}
// Past review remarks take at most this share of the lessons' budget, so the context never grows.
const remarkBudget = 2_000;
// A lesson needs revalidation once its files changed this many times, or all disappeared.
export const staleCommits = 3;

export function createProjectMemory({ getState, commit, belongs, memory, now, localStamp, memoryPath, journalPath, notify = () => {}, searchArchive = () => [] }: MemoryServices) {
  function projectNotes(project: string) {
    const file = memoryPath(project);
    return existsSync(file) ? readFileSync(file, 'utf8') : '';
  }
  function indexLessonsByPath(lessons: Lesson[], repo: string) {
    const byPath = new Map<string, string[]>();
    let remaining = 8_000 - 2; // JSON object delimiters
    let links = 0;
    for (const lesson of lessons) {
      if (lesson.repo && lesson.repo !== repo) continue;
      let lessonLinks = 0;
      for (const path of new Set(lesson.files || [])) {
        if (!validPath(path)) continue;
        const texts = byPath.get(path);
        const cost = JSON.stringify(lesson.text).length + (texts ? 1 : JSON.stringify(path).length + 4);
        if (cost > remaining) continue;
        if (texts) texts.push(lesson.text);
        else byPath.set(path, [lesson.text]);
        remaining -= cost;
        if (++links === 40) return Object.fromEntries(byPath);
        if (++lessonLinks === 4) break;
      }
    }
    return Object.fromEntries(byPath);
  }
  // Every lesson and past review remark on a file of the repository, one JSON line per path, without the prompt's limits.
  function fullLessonIndex(lessons: Lesson[], repo: string, remarks: PastRemark[]) {
    const byPath = new Map<string, string[]>();
    for (const lesson of lessons) {
      if (lesson.repo && lesson.repo !== repo) continue;
      for (const path of new Set(lesson.files || [])) {
        if (validPath(path)) byPath.set(path, [...(byPath.get(path) || []), lesson.text]);
      }
    }
    const remarksByPath = new Map<string, PastRemark[]>();
    for (const item of remarks) if (validPath(item.path)) remarksByPath.set(item.path, [...(remarksByPath.get(item.path) || []), item]);
    return [...new Set([...byPath.keys(), ...remarksByPath.keys()])].map(path => {
      const { lines } = remarkLines(remarksByPath.get(path) || [], remarkBudget);
      return JSON.stringify({ path, leçons: byPath.get(path) || [], ...(lines.length ? { remarquesDeRevue: lines } : {}) }) + '\n';
    }).join('');
  }
  async function memoryContext(project: string, brief: string, repos: Repo[], files: (string | { path: string; repo?: string })[] = [], indexByPath = false, readers: (Agent | undefined)[] = [], mission?: string) {
    const can = (key: string) => readers.every(agent => !agent || allowed(agent, key));
    const { tasks = [], lessons: allLessons } = getState();
    const repoIds = repos.map(repo => repo.id);
    // Files the caller names, and those the brief mentions before any file is known.
    const targets = [...files.map(file => typeof file === 'string' ? { path: file } : file), ...lessonPaths(brief).map(path => ({ path }))]
      .map(target => ({ ...target, path: posix.normalize(target.path) }));
    const links = createLessonLinks(tasks, project);
    const past = (scope?: typeof targets) => !can('memory') ? [] : pastRemarks(tasks, allLessons, { project, repos: repoIds, targets: scope, mission });
    const direct = past(targets);
    // A first development does not know its files yet: the wording of the brief brings the closest remarks.
    const similar = new Set(mission && !files.length ? similarRemarks(past().filter(item => !targets.some(target => target.path === item.path)), brief) : []);
    const remarks = remarkLines([...direct, ...similar], remarkBudget);
    // Agents see which lessons predate many changes to their files, so they weigh them accordingly.
    const lessons = !can('memory') ? [] : getState().lessons.filter(item => item.project === project && activeLesson(item))
      .map(item => ({ ...item, linked: links.linked(item, targets), text: (item.review?.stale ? '[À revalider : fichiers modifiés depuis] ' : '') + lessonContent(item) }));
    // Archived entries join the candidates when they match the brief.
    const entries = !can('journal') ? [] : [...getState().journal.filter(item => item.project === project && item.kind !== 'lesson'),
      ...searchArchive(project, searchQuery(brief, repos, files).query)];
    const context = await memory.context(project, {
      notes: can('memory') ? projectNotes(project) : '', brief, repos, files, lessons,
      reserved: remarks.lines.reduce((sum, line) => sum + line.length + 2, 0),
      journal: entries.map(item => ({
        repo: item.repo, text: localStamp(item.date).replace('T', ' ') + ' · ' + item.title +
          (item.detail ? ' — ' + item.detail.slice(0, 300) : ''),
      })),
    });
    const { picks } = context;
    if (remarks.lines.length) Object.assign(context, { remarquesDeRevue: remarks.lines });
    if (indexByPath && repos.length === 1) {
      const positions = new Set<number>(picks.leçons.map(({ position }) => position));
      const ordered = [...Array.from(positions, position => lessons[position]), ...lessons.filter((_, position) => !positions.has(position))];
      Object.assign(context, { leçonsParChemin: indexLessonsByPath(ordered, repos[0].id) });
      // Not enumerable, so prompts never include it. Native development writes it next to the sources.
      Object.defineProperty(context, 'lessonIndex', { value: fullLessonIndex(ordered, repos[0].id, past()) });
    }
    // The trace records what the agent received, with short snapshots, since lessons and notes change later.
    const trace = {
      date: now(), brief: String(brief ?? '').slice(0, 200), files: files.slice(0, 20).map(file => typeof file === 'string' ? file : file.path),
      lessons: picks.leçons.map(({ position, matched, link }) => ({ id: lessons[position]?.id, text: String(lessons[position]?.text ?? '').slice(0, 300), matched,
        ...(link ? { because: { ...link, mission: links.origin(lessons[position], link.path) } } : {}) })),
      ...(remarks.sent.length ? { remarks: remarks.sent.map(item => ({ id: JSON.stringify([item.mission.id, item.repo, item.path, item.text]), text: item.text.slice(0, 300), matched: true,
        because: { relation: similar.has(item) ? 'brief' as const : 'review' as const, path: item.path, mission: item.mission } })) } : {}),
      notes: picks.notes.map(({ text, matched }) => ({ excerpt: text.split('\n').find(line => line.trim())?.replace(/^#+\s*/, '').slice(0, 120) || '', matched })),
      journal: picks.journal.map(({ position, matched }) => ({ id: entries[position]?.id, title: String(entries[position]?.title ?? '').slice(0, 200), matched })),
    };
    return Object.defineProperty(context, 'trace', { value: trace }) as typeof context & { trace: typeof trace };
  }
  // Merges the traces of one mission's successive calls (each development step, then the review).
  type Trace = Awaited<ReturnType<typeof memoryContext>>['trace'];
  function mergeTrace(previous?: Trace, trace?: Trace) {
    if (!trace) return previous;
    if (!previous) return trace;
    const union = <T>(left: T[], right: T[], key: keyof T) => [...new Map([...left, ...right].map(item => [item[key], item])).values()];
    return { ...trace, files: [...new Set([...previous.files, ...trace.files])].slice(0, 40),
      lessons: union(previous.lessons, trace.lessons.map(item => ({
        ...item, matched: item.matched || previous.lessons.some(earlier => earlier.id === item.id && earlier.matched),
      })), 'id'), notes: union(previous.notes, trace.notes, 'excerpt'),
      journal: union(previous.journal, trace.journal, 'id'),
      ...(previous.remarks || trace.remarks ? { remarks: union(previous.remarks || [], trace.remarks || [], 'id') } : {}) };
  }
  const journalKinds: Record<string, string> = { analysis: 'Analyse', decision: 'Décision', issue: 'Issue', mission: 'Mission', review: 'Revue', publication: 'Publication', merge: 'Merge', failure: 'Échec', lesson: 'Leçon' };
  // The journal kept in state feeds the UI and the prompts; the Markdown archive keeps every entry.
  // An entry marked attention also notifies the person, once the state change is saved.
  function addJournal(next: State, project: string, { attention, path, ...entry }: JournalInput) {
    const item = { id: randomUUID(), project, date: now(), ...entry };
    next.journal.unshift(item);
    if (attention) {
      const name = next.projects?.find(candidate => candidate.id === project)?.name;
      setImmediate(() => notify({ project: name, title: item.title, detail: item.detail, path }));
    }
    const line = '- ' + localStamp(item.date).replace('T', ' ') + ' · ' + (journalKinds[item.kind] || item.kind) + ' · ' + item.title +
      (item.detail ? ' — ' + item.detail.replace(/\s+/g, ' ').slice(0, 500) : '') + (item.links?.length ? ' (' + item.links.join(', ') + ')' : '') + '\n';
    try {
      appendFileSync(journalPath(project), line, { mode: 0o600 });
    } catch {
      // The state copy remains available.
    }
  }
  const lessonKey = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();
  function addLessons(next: State, project: string, texts: string[], source?: Source) {
    const known = new Set(next.lessons.filter(item => item.project === project && item.status !== 'dismissed').map(item => lessonKey(item.text)));
    for (const text of texts || []) {
      if (known.has(lessonKey(text))) continue;
      known.add(lessonKey(text));
      const { files = [], ...origin } = source || {};
      const paths = [...new Set([...lessonPaths(text), ...files.filter(validPath)])].slice(0, 8);
      next.lessons.unshift({ id: randomUUID(), project, text, status: 'pending', date: now(), ...origin, ...(paths.length ? { files: paths } : {}) });
    }
  }
  // Compares accepted lessons with the history of the files they concern in the local clones.
  // A lesson is stale once those files changed staleCommits times since it was accepted, or all disappeared.
  const lessonReviews = new Map();
  async function reviewLessons(projectId: string, { force = false } = {}) {
    if (lessonReviews.has(projectId) || (!force && Date.now() - (lessonReviews.get('at:' + projectId) || 0) < 3_600_000)) return;
    lessonReviews.set(projectId, true);
    try {
      const repos = getState().repos.filter(repo => repo.project === projectId && repo.path);
      const lessons = getState().lessons.filter(item => item.project === projectId && activeLesson(item) && item.files?.length);
      const results = new Map<string, NonNullable<Lesson['review']>>();
      for (const lesson of lessons) {
        if (!lesson.files?.length) continue;
        const since = lesson.decided || lesson.date;
        const targets = lesson.repo ? repos.filter(repo => repo.id === lesson.repo) : repos;
        let commits = 0;
        const present = new Set();
        let readable = false;
        for (const repo of targets) {
          const tracked = await localGit(repo.path, ['ls-tree', '-r', '--name-only', '-z', 'HEAD', '--', ...lesson.files]).catch(() => null);
          if (tracked === null) continue;
          readable = true;
          for (const path of tracked.split('\0').filter(Boolean)) present.add(path);
          const log = await localGit(repo.path, ['log', '--since=' + since, '--format=%H', 'HEAD', '--', ...lesson.files]).catch(() => '');
          commits += log.split('\n').filter(Boolean).length;
        }
        if (!readable) continue;
        const missing = lesson.files.filter(path => !present.has(path));
        results.set(lesson.id, { checked: now(), commits, missing, stale: commits >= staleCommits || missing.length === lesson.files.length });
      }
      if (!results.size) return;
      commit(next => {
        for (const [id, review] of results) {
          const lesson = belongs(next.lessons, id, projectId);
          if (!lesson?.files?.length || !activeLesson(lesson)) continue;
          const becameStale = review.stale && !lesson.review?.stale;
          lesson.review = review;
          if (becameStale) addJournal(next, projectId, { kind: 'lesson', title: 'Leçon à revalider', repo: lesson.repo, attention: true, path: 'memory/' + projectId,
            detail: lesson.text.slice(0, 200) + ' — ' + (review.missing.length === lesson.files.length ? 'fichiers supprimés' : review.commits + ' commits sur ses fichiers') });
        }
      });
    } finally {
      lessonReviews.delete(projectId);
      lessonReviews.set('at:' + projectId, Date.now());
    }
  }
  function journalEntry(project: string, entry?: JournalInput, lessons?: string[], source?: Source) {
    commit(next => {
      if (entry) addJournal(next, project, entry);
      if (lessons?.length) addLessons(next, project, lessons, source);
    });
  }

  return { projectNotes, memoryContext, mergeTrace, addJournal, addLessons, journalEntry, reviewLessons };
}
