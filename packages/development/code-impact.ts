// What a proposal touches outside its diff, in a few lines: who uses the exported symbols it changes,
// which tests reach them, and the imports it breaks.
import type { RepoBase } from './git.js';
import { localGit } from './git.js';
import { readBlobs, type CodeIndex, type Usage } from './code-index.js';

const maxFiles = 12;
const maxTests = 3;
const maxDefinitions = 5;
const maxLines = 40;

/** Lines of the new version that each file changes. A deletion marks the lines around it. */
export async function changedLines(path: string, from: string, sha: string) {
  const diff = await localGit(path, ['-c', 'color.ui=never', '-c', 'core.quotepath=off', 'diff', '--no-ext-diff', '--no-textconv', '-U0', from, sha, '--'], { maxBytes: 20_000_000 });
  const changed = new Map<string, [number, number][]>();
  let ranges: [number, number][] | undefined;
  let header = false;
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) { header = true; ranges = undefined; }
    // Past the header of a file, an added line may itself start with `++ b/`.
    else if (header && line.startsWith('+++ b/')) changed.set(line.slice(6).replace(/\t$/, ''), ranges = []);
    const hunk = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!hunk) continue;
    header = false;
    const [start, count] = [Number(hunk[1]), Number(hunk[2] ?? 1)];
    ranges?.push(count ? [start, start + count - 1] : [start, start + 1]);
  }
  return changed;
}

// « src/cart.ts:12,40 »: one entry per file keeps the list short.
export function byFile(usages: Usage[], limit = maxFiles) {
  const files = new Map<string, number[]>();
  for (const { path, line } of usages) files.set(path, [...(files.get(path) || []), line]);
  const all = [...files].map(([path, lines]) => path + ':' + lines.slice(0, 6).join(',') + (lines.length > 6 ? '…' : ''));
  return all.length > limit ? [...all.slice(0, limit), '+' + (all.length - limit) + ' fichiers'] : all;
}

export function codeImpact(index: CodeIndex, files: string[], changed: Map<string, [number, number][]>, limit = maxFiles) {
  const usages: Record<string, Record<string, string[]>> = {};
  const tests: Record<string, string[]> = {};
  const broken: string[] = [];
  for (const path of files) {
    // A deleted file has no facts, but its importers are still there: the text search names them.
    if (!index.covers(path)) continue;
    const ranges = changed.get(path) || [];
    const symbols = index.exports(path).filter(item => ranges.some(([start, end]) => start <= item.end && end >= item.line));
    for (const { name } of symbols.slice(0, 10)) {
      const found = byFile(index.usages(path, name).filter(item => item.path !== path), limit);
      if (found.length) (usages[path] ||= {})[name] = found;
    }
    const reached = index.tests(path);
    if (reached.length) tests[path] = [...reached.slice(0, maxTests).map(item => item.path + (item.via ? ' (via ' + item.via + ')' : '')),
      ...(reached.length > maxTests ? ['+' + (reached.length - maxTests)] : [])];
    broken.push(...index.brokenImports(path).map(item => item.path + ':' + item.line + ' importe « ' + item.name + ' », introuvable depuis ' + path));
  }
  return { usages, tests, broken: broken.slice(0, 20) };
}

/** Answers « who uses this symbol »: its definitions and their uses, each with its line of code. */
export async function symbolUsages(index: CodeIndex, base: RepoBase, name: string, path = '') {
  const definitions = index.definitions(name).filter(item => !path || item.path === path);
  const listed = definitions.slice(0, maxDefinitions).map(item => ({ item, usages: index.usages(item.path, name) }));
  const kept = listed.map(({ usages }) => usages.slice(0, Math.floor(maxLines / listed.length)));
  const contents = await readBlobs(base, [...new Set([...listed.map(({ item }) => item.path), ...kept.flat().map(item => item.path)])]);
  const lines = new Map([...contents].map(([file, content]) => [file, content.split('\n')]));
  const at = ({ path: file, line }: Usage) => file + ':' + line + ' · ' + (lines.get(file)?.[line - 1] ?? '').trim().slice(0, 160);
  return { définitions: listed.map(({ item, usages }, i) => ({ nature: item.kind, définition: at(item), jusquà: item.end, total: usages.length, utilisations: kept[i].map(at) })),
    ...(definitions.length > maxDefinitions ? { autresDéfinitions: definitions.length - maxDefinitions } : {}),
    ...(index.uncovered.length ? { fichiersNonCouverts: index.uncovered.length } : {}) };
}
