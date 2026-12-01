import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { localGit, validPath } from './git.mjs';
import { isMerged } from './delivery.mjs';

/** @param {import('./types.mjs').Lesson} lesson */
export const activeLesson = lesson => lesson.status === 'accepted' && !lesson.replacedBy;

/** @param {import('./types.mjs').Lesson} lesson */
function lessonContent(lesson) {
  const { decision } = lesson;
  if (!decision) return lesson.text;
  return ['Décision · ' + lesson.text, 'Auteur · ' + decision.author, 'Date · ' + decision.date,
    decision.reason && 'Raison · ' + decision.reason,
    decision.alternatives && 'Alternatives écartées · ' + decision.alternatives].filter(Boolean).join('\n');
}

const words = text => new Set(text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').match(/[\p{L}\p{N}]+/gu) || []);
function similar(left, right) {
  if (left.trim().toLowerCase() === right.trim().toLowerCase()) return true;
  const a = words(left);
  const b = words(right);
  if (Math.min(a.size, b.size) < 4) return false;
  const shared = [...a].filter(word => b.has(word)).length;
  return 2 * shared / (a.size + b.size) >= 0.8;
}

/** @param {import('./types.mjs').Lesson[]} lessons */
export function lessonDuplicates(lessons) {
  const candidates = lessons.filter(lesson => lesson.status !== 'dismissed' && !lesson.replacedBy);
  const pairs = [];
  for (const [index, left] of candidates.entries()) {
    for (const right of candidates.slice(index + 1)) {
      if (left.project === right.project && (!left.repo || !right.repo || left.repo === right.repo) && similar(left.text, right.text)) {
        pairs.push([left.id, right.id]);
      }
    }
  }
  return pairs;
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
function requestedCorrections(task) {
  return task.correctionsRequested ?? (task.review?.verdict === 'changes' || task.feedback?.verdict === 'changes' ||
    task.events?.some(event => event.label === 'Corrections demandées'));
}

function reviewRemarks(review) {
  const remarks = [...(review?.comments || []).map(comment => comment.body), ...(review?.suggestions || [])];
  if (!remarks.length && review?.verdict === 'changes') {
    remarks.push(...(review.comment || '').split('\n').filter(text => words(text).size >= 4));
  }
  return remarks.map(text => String(text ?? '').trim().slice(0, 1000)).filter(Boolean);
}

/** @param {import('./types.mjs').Task} task */
function storedRemarks(task) {
  return [...(task.reviewRemarks || []), ...reviewRemarks(task.review),
    ...reviewRemarks({ verdict: task.feedback?.verdict, comment: task.feedback?.review,
      comments: task.feedback?.remarksByLine, suggestions: task.feedback?.suggestions })];
}

/** @param {import('./types.mjs').Task} task */
export function rememberReview(task, review) {
  if (task.confidential) return;
  task.correctionsRequested = Boolean(review.verdict === 'changes' || requestedCorrections(task));
  task.reviewRemarks = [...new Set([...storedRemarks(task), ...reviewRemarks(review)])];
}

/** @param {import('./types.mjs').State} state */
export function proposeRecurringLessons(state, project, date) {
  const groups = [];
  for (const task of state.tasks.slice().reverse()) {
    if (task.project !== project || task.confidential) continue;
    for (const text of new Set(storedRemarks(task))) {
      let group = groups.find(candidate => similar(candidate.text, text));
      if (!group) groups.push(group = { text, missions: new Set() });
      group.missions.add(task.id);
    }
  }
  const known = state.lessons.filter(lesson => lesson.project === project && lesson.recurringRemark);
  for (const { text, missions } of groups) {
    if (missions.size < 3) continue;
    const existing = known.find(lesson => similar(lesson.recurringRemark, text));
    if (existing) {
      existing.missions = [...new Set([...existing.missions, ...missions])];
      continue;
    }
    /** @type {import('./types.mjs').Lesson} */
    const lesson = { id: randomUUID(), project, date, status: 'pending', origin: 'Remarque de revue récurrente',
      text: text.slice(0, 300), recurringRemark: text, missions: [...missions] };
    state.lessons.unshift(lesson);
    known.push(lesson);
  }
}

// Paths a lesson names, in backquotes or as a path with a known extension.
const pathPattern = /`([^`\s]+)`|(?<![\w/.-])((?:[\w.-]+\/)*[\w.-]+\.(?:[cm]?[jt]sx?|json|ya?ml|md|py|go|rs|java|kt|rb|php|css|html|sql|toml|sh))(?![\w/-])/g;
export function lessonPaths(text) {
  return [...String(text ?? '').matchAll(pathPattern)].map(match => (match[1] || match[2]).replace(/^\.\//, '').replace(/[.,;:]$/, ''))
    .filter(path => /[./]/.test(path) && !/^https?:/.test(path) && validPath(path));
}
// Shared memory file, versioned in a repository so other people can import the team's knowledge.
export const sharedMemoryPath = '.local-ai-team/memoire.md';
const oneLine = text => String(text ?? '').replace(/\s+/g, ' ').trim();
export function formatSharedMemory({ project, notes, lessons, repos, date }) {
  const repoName = id => repos.find(repo => repo.id === id)?.name;
  return ['# Mémoire partagée · ' + oneLine(project), '<!-- local-ai-team-memory v1 · ' + date + ' -->',
    'Exportée par Local AI Team. À l’import, les leçons attendent une validation et les notes ne remplacent que des notes vides.',
    '## Notes', '<!-- notes:start -->', String(notes ?? '').trim(), '<!-- notes:end -->',
    '## Leçons', '<!-- lessons:start -->',
    lessons.map(lesson => '- ' + oneLine(lesson.text) + (repoName(lesson.repo) ? ' <!-- repo: ' + oneLine(repoName(lesson.repo)) + ' -->' : '')).join('\n'),
    '<!-- lessons:end -->'].join('\n\n').replace(/\n{3,}/g, '\n\n') + '\n';
}
export function parseSharedMemory(text) {
  const source = String(text ?? '');
  if (!source.includes('<!-- local-ai-team-memory v1')) throw new Error('Ce fichier n’est pas une mémoire exportée par Local AI Team.');
  const between = (start, end) => {
    const from = source.indexOf(start);
    const to = source.indexOf(end, from + start.length);
    return from === -1 || to === -1 ? '' : source.slice(from + start.length, to).trim();
  };
  const lessons = between('<!-- lessons:start -->', '<!-- lessons:end -->').split('\n').map(line => /^\s*-\s+(.+?)(?:\s*<!-- repo: (.+?) -->)?\s*$/.exec(line))
    .filter(Boolean).map(([, lesson, repo]) => ({ text: lesson.trim().slice(0, 300), repo: repo?.trim() })).filter(lesson => lesson.text);
  return { notes: between('<!-- notes:start -->', '<!-- notes:end -->'), lessons };
}
// A lesson needs revalidation once its files changed this many times, or all disappeared.
export const staleCommits = 3;

export function createProjectMemory(/** @type {import('./types.mjs').ServiceContext} */ { getState, commit, belongs, memory, now, localStamp, memoryPath, journalPath, notify = () => {} }) {
  function projectNotes(project) {
    const file = memoryPath(project);
    return existsSync(file) ? readFileSync(file, 'utf8') : '';
  }
  function indexLessonsByPath(lessons, repo) {
    const byPath = new Map();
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
  // Every lesson linked to a file of the repository, one JSON line per path, without the prompt's limits.
  function fullLessonIndex(lessons, repo) {
    const byPath = new Map();
    for (const lesson of lessons) {
      if (lesson.repo && lesson.repo !== repo) continue;
      for (const path of new Set(lesson.files || [])) {
        if (validPath(path)) byPath.set(path, [...(byPath.get(path) || []), lesson.text]);
      }
    }
    return [...byPath].map(([path, texts]) => JSON.stringify({ path, leçons: texts }) + '\n').join('');
  }
  async function memoryContext(project, brief, repos, files = [], indexByPath = false) {
    // Agents see which lessons predate many changes to their files, so they weigh them accordingly.
    const lessons = getState().lessons.filter(item => item.project === project && activeLesson(item))
      .map(item => ({ ...item, text: (item.review?.stale ? '[À revalider : fichiers modifiés depuis] ' : '') + lessonContent(item) }));
    const entries = getState().journal.filter(item => item.project === project && item.kind !== 'lesson');
    const context = await memory.context(project, {
      notes: projectNotes(project), brief, repos, files, lessons,
      journal: entries.map(item => ({
        repo: item.repo, text: localStamp(item.date).replace('T', ' ') + ' · ' + item.title +
          (item.detail ? ' — ' + item.detail.slice(0, 300) : ''),
      })),
    });
    const { picks } = context;
    if (indexByPath && repos.length === 1) {
      const positions = new Set(picks.leçons.map(({ position }) => position));
      const ordered = [...Array.from(positions, position => lessons[position]), ...lessons.filter((_, position) => !positions.has(position))];
      Object.assign(context, { leçonsParChemin: indexLessonsByPath(ordered, repos[0].id) });
      // Not enumerable, so prompts never include it. Native development writes it next to the sources.
      Object.defineProperty(context, 'lessonIndex', { value: fullLessonIndex(ordered, repos[0].id) });
    }
    // The trace records what the agent received, with short snapshots, since lessons and notes change later.
    const trace = {
      date: now(), brief: String(brief ?? '').slice(0, 200), files: files.slice(0, 20).map(file => typeof file === 'string' ? file : file.path),
      lessons: picks.leçons.map(({ position, matched }) => ({ id: lessons[position]?.id, text: String(lessons[position]?.text ?? '').slice(0, 300), matched })),
      notes: picks.notes.map(({ text, matched }) => ({ excerpt: text.split('\n').find(line => line.trim())?.replace(/^#+\s*/, '').slice(0, 120) || '', matched })),
      journal: picks.journal.map(({ position, matched }) => ({ id: entries[position]?.id, title: String(entries[position]?.title ?? '').slice(0, 200), matched })),
    };
    Object.defineProperty(context, 'trace', { value: trace });
    return context;
  }
  // Merges the traces of one mission's successive calls (each development step, then the review).
  function mergeTrace(previous, trace) {
    if (!trace) return previous;
    if (!previous) return trace;
    const union = (left, right, key) => [...new Map([...left, ...right].map(item => [item[key] ?? item.excerpt, item])).values()];
    return { ...trace, files: [...new Set([...previous.files, ...trace.files])].slice(0, 40),
      lessons: union(previous.lessons, trace.lessons.map(item => ({
        ...item, matched: item.matched || previous.lessons.some(earlier => earlier.id === item.id && earlier.matched),
      })), 'id'), notes: union(previous.notes, trace.notes, 'excerpt'),
      journal: union(previous.journal, trace.journal, 'id') };
  }
  const journalKinds = { analysis: 'Analyse', decision: 'Décision', issue: 'Issue', mission: 'Mission', review: 'Revue', publication: 'Publication', merge: 'Merge', failure: 'Échec', lesson: 'Leçon' };
  // The journal kept in state feeds the UI and the prompts; the Markdown archive keeps every entry.
  // An entry marked attention also notifies the person, once the state change is saved.
  function addJournal(next, project, /** @type {Partial<import('./types.mjs').JournalEntry> & { attention?: boolean, path?: string }} */ { attention, path, ...entry }) {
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
  const lessonKey = text => text.toLowerCase().replace(/\s+/g, ' ').trim();
  function addLessons(next, project, texts, source) {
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
  async function reviewLessons(projectId, { force = false } = {}) {
    if (lessonReviews.has(projectId) || (!force && Date.now() - (lessonReviews.get('at:' + projectId) || 0) < 3_600_000)) return;
    lessonReviews.set(projectId, true);
    try {
      const repos = getState().repos.filter(repo => repo.project === projectId && repo.path);
      const lessons = getState().lessons.filter(item => item.project === projectId && activeLesson(item) && item.files?.length);
      const results = new Map();
      for (const lesson of lessons) {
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
          if (!lesson || !activeLesson(lesson)) continue;
          const becameStale = review.stale && !lesson.review?.stale;
          lesson.review = review;
          if (becameStale) addJournal(next, projectId, { kind: 'lesson', title: 'Leçon à revalider', repo: lesson.repo, attention: true, path: 'memory',
            detail: lesson.text.slice(0, 200) + ' — ' + (review.missing.length === lesson.files.length ? 'fichiers supprimés' : review.commits + ' commits sur ses fichiers') });
        }
      });
    } finally {
      lessonReviews.delete(projectId);
      lessonReviews.set('at:' + projectId, Date.now());
    }
  }
  function journalEntry(project, entry, lessons, source) {
    commit(next => {
      if (entry) addJournal(next, project, entry);
      if (lessons?.length) addLessons(next, project, lessons, source);
    });
  }

  return { projectNotes, memoryContext, mergeTrace, addJournal, addLessons, journalEntry, reviewLessons };
}
