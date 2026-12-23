// Links between missions, files, review remarks and lessons. They are read from the missions and lessons
// already stored, so deleting a project or dismissing a lesson leaves nothing behind.
import { posix } from 'node:path';
import type { FileRemark, Lesson, Task } from './types.js';
import { activeLesson, remarkTerms, sameRemark, words } from './lesson-analysis.js';

export interface FileTarget { path: string; repo?: string }
export interface PastRemark extends FileRemark { mission: { id: string; title: string; project: string }; date: string }

const maxRemarks = 5;
const maxRemarkText = 400;
const savedPerMission = 40;

type Comments = { path?: string; body: string }[] | undefined;
const patchesOf = (task: Task) => task.patches?.length ? task.patches : task.pull ? [{ ...task.pull, id: task.repos?.[0] }] : [];
// Both variants of a comparison are the same mission.
const missionOf = (task: Task) => task.comparison?.original || task.id;

function located(task: Task, comments: Comments): FileRemark[] {
  return (comments || []).flatMap(({ path, body }) => {
    const text = String(body ?? '').trim().slice(0, 1000);
    if (!path || !text) return [];
    const file = posix.normalize(path);
    // A comment does not name its repository: with several, only a file changed in a single one is certain.
    const owners = task.repos?.length === 1 ? task.repos
      : patchesOf(task).filter(patch => patch.files?.includes(file)).map(patch => patch.id);
    return owners.length === 1 ? [{ repo: owners[0], path: file, text }] : [];
  });
}

/** Remarks of every review of a mission, with the file they concern. */
export function fileRemarks(task: Task, latest?: Comments): FileRemark[] {
  const all = [...(task.fileRemarks || []), ...located(task, task.feedback?.remarksByLine),
    ...located(task, task.review?.comments), ...located(task, latest)];
  return [...new Map(all.map(item => [JSON.stringify([item.repo, item.path, item.text]), item])).values()].slice(-savedPerMission);
}

const targeted = (targets: FileTarget[], repo: string, path: string) =>
  targets.some(target => target.path === path && (!target.repo || target.repo === repo));

const publicTasks = (tasks: Task[], project: string) => tasks.filter(task => task.project === project && !task.confidential);

/** Remarks made by earlier missions, most recent first, only on the targets when they are given. */
export function pastRemarks(tasks: Task[], lessons: Lesson[], { project, repos, targets, mission }:
{ project: string; repos: string[]; targets?: FileTarget[]; mission?: string }): PastRemark[] {
  if (targets && !targets.length) return [];
  const own = tasks.find(task => task.id === mission);
  const group = own ? missionOf(own) : mission;
  const candidates = publicTasks(tasks, project).filter(task => missionOf(task) !== group)
    .sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? '')))
    .flatMap(task => fileRemarks(task).reverse()
      .filter(item => repos.includes(item.repo) && (!targets || targeted(targets, item.repo, item.path)))
      .map(item => ({ ...item, mission: { id: task.id, title: task.title, project }, date: String(task.date ?? '') })));
  if (!candidates.length) return [];
  // A lesson speaks for its remark: an active one is already sent, a dismissed one must not come back this way.
  const settled = lessons.filter(lesson => lesson.project === project && (activeLesson(lesson) || lesson.status === 'dismissed' || lesson.replacedBy))
    .map(lesson => ({ repo: lesson.repo, terms: [lesson.text, lesson.recurringRemark].filter(text => text !== undefined).map(remarkTerms) }));
  const kept: { item: PastRemark; terms: ReturnType<typeof remarkTerms> }[] = [];
  for (const item of candidates) {
    const terms = remarkTerms(item.text);
    if (settled.some(lesson => (!lesson.repo || lesson.repo === item.repo) && lesson.terms.some(other => sameRemark(other, terms)))) continue;
    if (kept.some(other => other.item.repo === item.repo && other.item.path === item.path && sameRemark(other.terms, terms))) continue;
    kept.push({ item, terms });
  }
  return kept.map(({ item }) => item);
}

const commonPathWords = new Set(remarkTerms('src lib app apps main index test tests spec unit packages components utils types').content);
// Short words are dropped before their endings are: « dates » becomes « dat ».
const longWords = (text: string) => [...remarkTerms([...words(text.replace(/([a-z])([A-Z])/g, '$1 $2'))].filter(word => word.length >= 4).join(' ')).content];

/** Remarks close to a brief that names no file: a shared word in the path, or two in the remark. Closest first. */
export function similarRemarks(remarks: PastRemark[], brief: string): PastRemark[] {
  const wanted = new Set(longWords(brief));
  return remarks.map(item => {
    const inPath = longWords(item.path.replace(/\.[^./]+$/, '')).filter(word => wanted.has(word) && !commonPathWords.has(word)).length;
    const inText = longWords(item.text).filter(word => wanted.has(word)).length;
    return { item, score: inPath || inText >= 2 ? 2 * inPath + inText : 0 };
  }).filter(({ score }) => score).sort((a, b) => b.score - a.score).slice(0, 3).map(({ item }) => item);
}

/** The remarks an agent receives, one line each, within the given number of characters. */
export function remarkLines(remarks: PastRemark[], budget: number) {
  const lines: string[] = [];
  const sent: PastRemark[] = [];
  for (const item of remarks.slice(0, maxRemarks)) {
    const text = item.text.length > maxRemarkText ? item.text.slice(0, maxRemarkText - 1) + '…' : item.text;
    const line = item.path + ' · mission « ' + String(item.mission.title ?? '').slice(0, 120) + ' » (' + item.date.slice(0, 10) + ') : ' + text;
    if (line.length > budget) continue;
    budget -= line.length + 2;
    lines.push(line);
    sent.push(item);
  }
  return { lines, sent };
}

/** Finds which missions behind a lesson worked on a file: they changed it, or were reviewed on it. */
export function createLessonLinks(tasks: Task[], project: string) {
  const byId = new Map(publicTasks(tasks, project).map(task => [task.id, task]));
  // Read once per mission: a recurring lesson can have many missions, and a review many files.
  const worked = new Map<string, FileTarget[]>();
  const touches = (task: Task, target: FileTarget) => {
    const files = worked.get(task.id) ?? [...patchesOf(task).flatMap(patch => (patch.files || []).map((path: string) => ({ path, repo: patch.id }))), ...fileRemarks(task)];
    worked.set(task.id, files);
    return files.some(file => file.path === target.path && (!target.repo || file.repo === target.repo));
  };
  const missions = (lesson: Lesson) => (lesson.missions || []).map(id => byId.get(id)).filter(task => task !== undefined);
  return {
    // A lesson with its own list of files already matches them. A recurring remark has none, and long lists are cut at eight.
    linked: (lesson: Lesson, targets: FileTarget[]) => lesson.files?.length && lesson.files.length < 8 ? []
      : targets.filter(target => missions(lesson).some(task => touches(task, target))).map(target => target.path),
    origin(lesson: Lesson, path: string) {
      const tasks = missions(lesson);
      const task = tasks.find(item => touches(item, { path })) ?? tasks[0];
      return task && { id: task.id, title: task.title, project };
    },
  };
}
