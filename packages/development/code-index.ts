// Read-only index of the JavaScript, TypeScript and Vue files of a commit: who uses a symbol, which tests
// reach a file. The facts of a file only depend on its content, so they are kept by blob: a new commit,
// another branch or a mission copy only reads the files that changed, and two revisions never mix.
import { randomUUID } from 'node:crypto';
import { posix } from 'node:path';
import { setImmediate as pause } from 'node:timers/promises';
import { parseExpression } from '@babel/parser';
import type { RepoBase } from './git.js';
import { localGit } from './git.js';
import { codePattern, readFacts, type FileFacts } from './code-facts.js';

export interface Usage { path: string; line: number }
export interface Definition { path: string; name: string; kind: string; line: number; end: number }
export type CodeIndex = NonNullable<Awaited<ReturnType<typeof codeIndex>>>;

const maxCodeFiles = 6_000;
const maxCodeBytes = 256_000;
const batchBytes = 8_000_000;
const maxCached = 30_000;
const cache = new Map<string, FileFacts | null>();
export const testPattern = /(?:^|\/)(?:tests?|__tests__|spec|e2e)\/|[._-](?:test|spec)\.[^/]+$/i;

/** Reads several files of a commit with one Git process. */
export async function readBlobs(base: Pick<RepoBase, 'path' | 'files'>, paths: string[]) {
  const contents = new Map<string, string>();
  for (let start = 0; start < paths.length;) {
    let size = 0;
    let end = start;
    while (end < paths.length && (end === start || size + base.files.get(paths[end])!.size <= batchBytes)) size += base.files.get(paths[end++])!.size;
    const batch = paths.slice(start, end);
    const mark = 'blob-' + randomUUID();
    const output = await localGit(base.path, ['cat-file', '--batch=' + mark], { input: batch.map(path => base.files.get(path)!.hash).join('\n') + '\n',
      timeout: 60_000, maxBytes: size * 3 + batch.length * 60 + 1000 });
    output.split(mark + '\n').slice(1).forEach((content, index) => contents.set(batch[index], content.slice(0, -1)));
    start = end;
  }
  return contents;
}

// JSON with comments and trailing commas, as in tsconfig.json, read as data.
function looseJson(source: string): any {
  const value = (node: any): any => node.type === 'ObjectExpression'
    ? Object.fromEntries(node.properties.filter((item: any) => item.type === 'ObjectProperty').map((item: any) => [item.key.value ?? item.key.name, value(item.value)]))
    : node.type === 'ArrayExpression' ? node.elements.map(value) : node.value;
  try { return value(parseExpression(source)) ?? {}; } catch { return {}; }
}

const extensions = ['.ts', '.tsx', '.mts', '.cts', '.d.ts', '.js', '.jsx', '.mjs', '.cjs', '.vue'];
/** Finds the file an import names: relative paths, aliases of the nearest tsconfig, workspace packages and compiled outputs. */
function createResolver(files: ReadonlyMap<string, unknown>, configs: Map<string, string>) {
  const packages: { name: string; dir: string; entries: string[] }[] = [];
  const projects = new Map<string, { dir: string; base?: string; paths: [string, string[]][]; outDir?: string; rootDir: string }>();
  const settings = (path: string, seen = new Set<string>()): any => {
    if (seen.has(path) || !configs.has(path)) return {};
    seen.add(path);
    const config = looseJson(configs.get(path)!);
    const dir = posix.dirname(path);
    const parents = [config.extends ?? []].flat().filter((name: unknown) => typeof name === 'string' && name.startsWith('.'))
      .map((name: string) => settings(posix.join(dir, name.endsWith('.json') ? name : name + '.json'), seen));
    const own = config.compilerOptions ?? {};
    const located = Object.fromEntries(['baseUrl', 'outDir', 'rootDir'].filter(key => typeof own[key] === 'string').map(key => [key, posix.join(dir, own[key])]));
    return Object.assign({}, ...parents, located, own.paths ? { paths: own.paths, pathsDir: located.baseUrl ?? dir } : {});
  };
  for (const [path, content] of configs) {
    const dir = posix.dirname(path);
    if (posix.basename(path) === 'package.json') {
      const { name, main, module, exports } = looseJson(content);
      const root = typeof exports === 'string' ? exports : typeof exports?.['.'] === 'string' ? exports['.'] : exports?.['.']?.import ?? exports?.['.']?.default;
      if (typeof name === 'string') packages.push({ name, dir, entries: [root, module, main, 'src/index', 'index'].filter(item => typeof item === 'string') });
    } else if (/^(?:tsconfig|jsconfig)\.json$/.test(posix.basename(path))) {
      const config = settings(path);
      projects.set(dir, { dir, base: config.baseUrl, outDir: config.outDir, rootDir: config.rootDir ?? dir,
        paths: Object.entries(config.paths ?? {}).filter(([, list]) => Array.isArray(list)).map(([key, list]) => [key, (list as string[]).map(item => posix.join(config.pathsDir, item))]) });
    }
  }
  packages.sort((a, b) => b.name.length - a.name.length);
  function file(target: string): string | undefined {
    const path = posix.normalize(target).replace(/\/$/, '');
    if (path.startsWith('..')) return;
    // TypeScript sources are imported under the name of their compiled file.
    const source = path.replace(/\.([cm]?)js(x?)$/, '.$1ts$2');
    const stem = path.replace(/\.[cm]?jsx?$/, '');
    return [path, source, stem + '.tsx', stem + '.d.ts', ...extensions.map(extension => path + extension), ...extensions.map(extension => posix.join(path, 'index' + extension))]
      .find(candidate => files.has(candidate));
  }
  function located(target: string) {
    const found = file(target);
    if (found) return found;
    for (const { outDir, rootDir } of projects.values()) {
      if (outDir && outDir !== rootDir && target.startsWith(outDir + '/')) {
        const source = file(posix.join(rootDir, target.slice(outDir.length + 1)));
        if (source) return source;
      }
    }
  }
  function project(from: string) {
    for (let dir = posix.dirname(from); ; dir = posix.dirname(dir)) {
      const found = projects.get(dir);
      if (found || dir === '.' || dir === '/') return found;
    }
  }
  return (from: string, name: string): string | undefined => {
    const clean = name.replace(/[?#].*$/, '');
    if (/^\.{1,2}(?:\/|$)/.test(clean)) return located(posix.join(posix.dirname(from), clean));
    const config = project(from);
    for (const [pattern, targets] of config?.paths ?? []) {
      const [before, after] = pattern.split('*');
      if (after === undefined ? clean !== pattern : !(clean.startsWith(before) && clean.endsWith(after) && clean.length >= before.length + after.length)) continue;
      const middle = after === undefined ? '' : clean.slice(before.length, clean.length - after.length);
      for (const target of targets) {
        const found = located(target.replace('*', middle));
        if (found) return found;
      }
    }
    if (config?.base) {
      const found = located(posix.join(config.base, clean));
      if (found) return found;
    }
    const owner = packages.find(item => clean === item.name || clean.startsWith(item.name + '/'));
    if (!owner) return;
    const rest = clean.slice(owner.name.length + 1);
    for (const entry of rest ? [rest, 'src/' + rest] : owner.entries) {
      const found = located(posix.join(owner.dir, entry));
      if (found) return found;
    }
  };
}

/** Null when the repository has no file to index, or too many to read them all. */
export async function codeIndex(base: Pick<RepoBase, 'path' | 'sha' | 'files'>) {
  const started = performance.now();
  const code = [...base.files.keys()].filter(path => codePattern.test(path) && !/(?:^|\/)(?:node_modules|vendor)\/|\.min\./.test(path));
  if (!code.length || code.length > maxCodeFiles) return null;
  const readable = code.filter(path => base.files.get(path)!.size <= maxCodeBytes);
  // The extension decides how a content is parsed.
  const key = (path: string) => base.files.get(path)!.hash + posix.extname(path) + (path.includes('.d.') ? '.d' : '');
  const missing = readable.filter(path => !cache.has(key(path)));
  const configs = [...base.files.keys()].filter(path => /(?:^|\/)(?:package|[tj]sconfig[^/]*)\.json$/.test(path) && base.files.get(path)!.size <= maxCodeBytes).slice(0, 500);
  const contents = await readBlobs(base, [...missing, ...configs]);
  let turn = performance.now();
  for (const path of missing) {
    let facts: FileFacts | null = null;
    // A file that cannot be parsed is reported as not covered, never as unused.
    try { facts = readFacts(path, contents.get(path)!); } catch { /* reported below */ }
    cache.set(key(path), facts);
    if (performance.now() - turn > 30) {
      // The worker keeps answering while a large repository is read.
      await pause();
      turn = performance.now();
    }
  }
  const files = new Map<string, FileFacts>();
  for (const path of readable) {
    const id = key(path);
    const facts = cache.get(id);
    if (facts === undefined) continue;
    // Most recently used last.
    cache.delete(id);
    cache.set(id, facts);
    if (facts) files.set(path, facts);
  }
  for (const id of cache.keys()) {
    if (cache.size <= maxCached) break;
    cache.delete(id);
  }
  const resolve = createResolver(base.files, new Map(configs.map(path => [path, contents.get(path)!])));
  const resolved = new Map<string, string | undefined>();
  const target = (from: string, name: string) => {
    const id = posix.dirname(from) + '\0' + name;
    if (!resolved.has(id)) resolved.set(id, resolve(from, name));
    return resolved.get(id);
  };
  const importers = new Map<string, Set<string>>();
  for (const [path, facts] of files) {
    for (const { from } of [...facts.imports, ...facts.exports]) {
      const found = from && target(path, from);
      if (!found || found === path) continue;
      if (!importers.has(found)) importers.set(found, new Set());
      importers.get(found)!.add(path);
    }
  }

  /** The file that declares an exported name, following re-exports. `open` means it may exist without being readable. */
  function origin(path: string, name: string, seen = new Set<string>()): { path: string; name: string } | 'open' | undefined {
    const id = path + '\0' + name;
    if (seen.has(id)) return;
    seen.add(id);
    const facts = files.get(path);
    if (!facts) return 'open';
    if (name === '*') return { path, name };
    const direct = facts.exports.find(item => item.name === name);
    if (direct) {
      const local = direct.from ? { from: direct.from, imported: direct.imported! } : facts.imports.find(item => item.imported !== '' && importedAs(facts, item, direct.local));
      if (!local) return { path, name };
      const next = target(path, local.from);
      return next ? origin(next, local.imported, seen) : 'open';
    }
    let unknown = Boolean(facts.open);
    for (const item of facts.exports.filter(entry => entry.name === '*')) {
      const next = target(path, item.from!);
      const found = next ? origin(next, name, seen) : 'open';
      if (found === 'open') unknown = true;
      else if (found) return found;
    }
    return unknown ? 'open' : undefined;
  }
  // `import { a } from 'x'; export { a }` re-exports a name without declaring it.
  const importedAs = (facts: FileFacts, item: FileFacts['imports'][number], local?: string) =>
    local !== undefined && !facts.declarations.some(entry => entry.name === local) && item.local === local;

  function usages(path: string, name: string): Usage[] {
    const found: Usage[] = [];
    const facts = files.get(path);
    const local = facts?.exports.find(item => item.name === name)?.local ?? name;
    if (facts && Object.hasOwn(facts.local, local)) found.push(...facts.local[local].map(({ line }) => ({ path, line })));
    // Files that reach this one, directly or through re-exports.
    const reached = new Set([path]);
    for (const current of reached) {
      for (const importer of importers.get(current) || []) {
        const other = files.get(importer)!;
        if (other.exports.some(item => item.from && target(importer, item.from) === current) || other.imports.some(item => item.local && target(importer, item.from) === current &&
          other.exports.some(entry => entry.local === item.local))) reached.add(importer);
        for (const item of other.imports) {
          if (target(importer, item.from) !== current) continue;
          if (item.imported === '*') {
            for (const { line, member } of item.uses) if (member && same(origin(current, member), path, name)) found.push({ path: importer, line });
          } else if (item.imported && same(origin(current, item.imported), path, name)) {
            found.push(...(item.uses.length ? item.uses : [{ line: item.line }]).map(({ line }) => ({ path: importer, line })));
          }
        }
      }
    }
    return [...new Map(found.map(item => [item.path + ':' + item.line, item])).values()].sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line);
  }
  const same = (found: ReturnType<typeof origin>, path: string, name: string) => typeof found === 'object' && found.path === path && found.name === name;

  return {
    sha: base.sha,
    /** Code files left out because they are too large or cannot be parsed. */
    uncovered: code.filter(path => !files.has(path)),
    stats: { files: files.size, parsed: missing.length, ms: Math.round(performance.now() - started) },
    covers: (path: string) => files.has(path),
    importers: (path: string) => [...(importers.get(path) || [])].sort(),
    exports: (path: string): Definition[] => {
      const facts = files.get(path);
      return (facts?.exports || []).filter(item => item.name !== '*' && !item.from).flatMap(item => {
        const found = facts!.declarations.find(entry => entry.name === (item.local ?? item.name));
        return found ? [{ ...found, path, name: item.name }] : [];
      });
    },
    definitions: (name: string): Definition[] => [...files].flatMap(([path, facts]) => {
      const exported = facts.exports.find(item => item.name === name && !item.from && item.local && item.local !== name);
      return facts.declarations.filter(item => item.name === name || item.name === exported?.local).map(item => ({ ...item, path, name }));
    }),
    usages,
    /** Names imported from a file, directly or through `export *`, that it does not export. Silent as soon as a doubt remains. */
    brokenImports(path: string) {
      const found: { path: string; line: number; name: string }[] = [];
      const reached = new Set([path]);
      for (const current of reached) {
        if (!files.get(current)?.exports.length) continue;
        for (const importer of importers.get(current) || []) {
          const other = files.get(importer)!;
          for (const item of [...other.imports, ...other.exports]) {
            if (!item.from || !item.imported || target(importer, item.from) !== current) continue;
            if (item.imported !== '*') {
              if (origin(current, item.imported) === undefined) found.push({ path: importer, line: item.line, name: item.imported });
            } else if ('name' in item && item.name === '*') reached.add(importer);
          }
        }
      }
      return found;
    },
    /** Tests that import a file, the closest first. `via` is the file in between. */
    tests(path: string, depth = 2) {
      const found: { path: string; via?: string }[] = [];
      const seen = new Map<string, string | undefined>([[path, undefined]]);
      let level = [path];
      for (let step = 0; step < depth && level.length; step++) {
        const next: string[] = [];
        for (const current of level) for (const importer of importers.get(current) || []) {
          if (seen.has(importer)) continue;
          const via = step === 0 ? undefined : seen.get(current) ?? current;
          seen.set(importer, via);
          // A file of the test folder that others import is a helper, not a test.
          if (testPattern.test(importer) && !importers.get(importer)?.size) found.push({ path: importer, ...(via ? { via } : {}) });
          else next.push(importer);
        }
        level = next;
      }
      return found;
    },
  };
}
