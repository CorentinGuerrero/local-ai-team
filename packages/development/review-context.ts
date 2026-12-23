import type { RepoBase } from './git.js';
import type { Agent, Patch } from '../core/types.js';
import { errorMessage } from '../core/errors.js';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { codeIndex, type CodeIndex } from './code-index.js';
import { changedLines, codeImpact, symbolUsages } from './code-impact.js';
import { localGit, namePattern, repoBase, revisionPattern, validPath } from './git.js';

/** The commit of an open pull request to read. */
export interface PullSource {
  origin?: string;
  sha: string;
  [key: string]: any;
}
/** A proposal to review. A pull request read without its sources has no path. */
export type ReviewedPatch = Pick<Patch, 'name' | 'sha' | 'diff'> & { path: string | null; [key: string]: any };
interface ReadRequest {
  tool?: string;
  repo?: string;
  path?: string;
  query?: string;
  line?: number;
}

// What a reviewer may read around the diff. Local models get less, their context window being small.
const limits = {
  default: { requests: 8, paths: 300, references: 8, setup: 12_000, exploration: 32_000 },
  ollama: { requests: 3, paths: 120, references: 4, setup: 2_000, exploration: 8_000 },
};
// Each reading step sends the whole prompt again: a large diff gets a single one.
const largeDiff = 30_000;
const maxOllamaDiff = 65_000;
const readLines = 160;
const readChars = 8_000;

const numbered = (lines: string[], first: number) => lines.map((line, index) => (first + index) + '\t' + line).join('\n');

async function text(base: RepoBase, path: string) {
  const info = base.files.get(path);
  if (!info || info.size > 256_000) return null;
  const content = await localGit(base.path, ['cat-file', 'blob', info.hash]);
  return content.includes('\0') || content.includes('�') ? null : content;
}

// Exact text occurrences at the reviewed commit, limited to the files a reviewer may read.
async function search(base: RepoBase, query: string) {
  let output;
  try {
    output = await localGit(base.path, ['grep', '-z', '-n', '-I', '-F', '--no-color', '--full-name', '--no-textconv', '-e', query, base.sha, '--'],
      { timeout: 15_000, maxBytes: 4_000_000 });
  } catch (error) {
    // git grep exits with 1 and no message when nothing matches.
    if (/a terminé avec le code 1\.$/.test(errorMessage(error))) return [];
    throw error;
  }
  return output.split('\n').flatMap(entry => {
    const [name, line, content] = entry.split('\0');
    const path = name.slice(base.sha.length + 1);
    return content !== undefined && base.files.has(path) ? [{ path, line: Number(line), content: content.trim().slice(0, 200) }] : [];
  });
}

// Files naming a modified file as a path segment, e.g. in an import, with or without its extension.
async function references(base: RepoBase, path: string) {
  const stem = posix.basename(path).replace(/\.[^.]+$/, '');
  if (!stem) return [];
  const named = new RegExp('/' + stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\p{L}\\p{N}_-])', 'u');
  const found = await search(base, '/' + stem).catch(() => []);
  return [...new Set(found.filter(item => item.path !== path && named.test(item.content)).map(item => item.path))];
}

// Fetches the reviewed commit of an existing pull request without touching the user's clone.
export async function checkoutPull(pull: PullSource, directory: string) {
  if (!namePattern.test(pull.origin!) || !revisionPattern.test(pull.sha) || !/^[1-9]\d*$/.test(String(pull.number))) throw new Error('Commit de PR invalide.');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const path = await mkdtemp(join(directory, 'pull-'));
  try {
    await localGit(path, ['init', '--bare', '--quiet']);
    await localGit(path, ['-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential', 'fetch',
      '--quiet', '--no-tags', '--depth=1', 'https://github.com/' + pull.origin + '.git', 'refs/pull/' + pull.number + '/head'], { timeout: 90_000 });
    if ((await localGit(path, ['rev-parse', 'FETCH_HEAD'])).trim() !== pull.sha) throw new Error('La PR a changé pendant sa lecture.');
    return path;
  } catch (error) {
    await rm(path, { recursive: true, force: true });
    throw error;
  }
}

// The diff with wider context, or the standard one when widening it costs too much.
async function widened(patch: ReviewedPatch, from: string) {
  const diff = (context: number) => localGit(patch.path!, ['-c', 'color.ui=never', 'diff', '--no-ext-diff', '--no-textconv', '-U' + context, from, patch.sha, '--'], { maxBytes: 20_000_000 });
  const standard = from === patch.base ? patch.diff : await diff(3);
  const wide = await diff(10).catch(() => '');
  return wide && wide.length <= Math.max(8_000, standard!.length * 1.4) ? wide : standard;
}

/**
 * Read-only view of the repositories at the reviewed commits: a starting context, and bounded
 * list, read and search requests. Nothing is executed and no working copy is created.
 * With the commits of the previous review, only the changes made since are given.
 */
export async function reviewContext(reviewer: Agent, patches: ReviewedPatch[], previous: { id: string, sha: string, base: string }[] | null = null) {
  const limit = reviewer.cli === 'ollama' ? limits.ollama : limits.default;
  const bases: RepoBase[] = [];
  const indexes = new Map<RepoBase, CodeIndex>();
  const overview = [];
  const changes = [];
  // Only files whose content the reviewer received in full or in part, besides the diff.
  const consulted = new Set();
  const label = (base: RepoBase, path: string) => (patches.length > 1 ? base.name + ' · ' : '') + path;
  // A base that moved would bring the changes of others into the diff, and a rewritten branch cannot be compared.
  const since = new Map();
  for (const patch of patches) {
    const last = previous?.find(item => item.id === patch.id);
    if (!last || !patch.path || last.base !== patch.base || last.sha === patch.sha || !revisionPattern.test(last.sha)) break;
    if (!await localGit(patch.path, ['merge-base', '--is-ancestor', last.sha, patch.sha]).then(() => true, () => false)) break;
    since.set(patch, last.sha);
  }
  const targeted = patches.length > 0 && since.size === patches.length;
  let left = limit.setup;
  for (const patch of patches) {
    const files = patch.files || [];
    let base;
    try {
      if (!patch.path) throw new Error('Sources indisponibles.');
      base = await repoBase({ id: patch.name, name: patch.name, path: patch.path, revision: { sha: patch.sha, branch: '', origin: '' } });
    } catch {
      overview.push({ dépôt: patch.name, commit: patch.sha, sources: 'indisponibles, seul le diff est fourni' });
      changes.push({ dépôt: patch.name, commit: patch.sha, diff: patch.diff });
      continue;
    }
    bases.push(base);
    const from = targeted ? since.get(patch) : patch.base;
    const diff = from ? await widened(patch, from).catch(() => targeted ? null : patch.diff) : patch.diff;
    if (diff === null) throw new Error('Les changements depuis la dernière revue sont illisibles.');
    changes.push({ dépôt: patch.name, commit: patch.sha, ...(targeted ? { depuis: from, modifiés: files } : {}), diff });
    const setup = [];
    for (const path of [...base.files.keys()].filter(name => name === 'package.json' || /^\.github\/workflows\/[^/]+\.ya?ml$/.test(name)).slice(0, 5)) {
      const content = await text(base, path);
      if (content === null || content.length > left) continue;
      left -= content.length;
      setup.push({ path, contenu: content });
      consulted.add(label(base, path));
    }
    // Without an index (other languages, repository too large, failure), the text search still names the files.
    const index = await codeIndex(base).catch(() => null);
    if (index) indexes.set(base, index);
    const valid = files.filter(validPath).slice(0, 40);
    const impact = index && from ? codeImpact(index, valid, await changedLines(patch.path!, from, patch.sha).catch(() => new Map()), limit.references) : null;
    const users: Record<string, string[]> = {};
    for (const path of valid) {
      let found = await references(base, path);
      // The exact uses replace the names of the files they come from.
      if (impact?.usages[path]) found = found.filter(name => !index!.covers(name));
      if (found.length) users[path] = found.length > limit.references ? [...found.slice(0, limit.references), '+' + (found.length - limit.references)] : found;
    }
    overview.push({ dépôt: patch.name, commit: patch.sha, nombreDeFichiers: base.files.size, arborescence: [...base.files.keys()].slice(0, limit.paths),
      configuration: setup, fichiersQuiCitentLesModifiés: users,
      ...(impact && Object.keys(impact.usages).length ? { utilisationsDesSymbolesModifiés: impact.usages } : {}),
      ...(impact && Object.keys(impact.tests).length ? { testsLiés: impact.tests } : {}),
      ...(impact?.broken.length ? { importsCassés: impact.broken } : {}) });
  }
  const size = changes.reduce((sum, change) => sum + change.diff!.length, 0);
  if (reviewer.cli === 'ollama' && size > maxOllamaDiff) throw new Error('Le diff est trop gros pour une revue avec Ollama (' + size + ' caractères, limite ' + maxOllamaDiff + '). Découpe la mission ou change de relecteur.');
  let budget = limit.exploration;

  async function answer(request: ReadRequest) {
    const base = bases.length === 1 && !request?.repo ? bases[0] : bases.find(item => item.id === request?.repo);
    if (!base) throw new Error('Dépôt inconnu ou sources indisponibles.');
    const query = String(request.query || '').slice(0, 200);
    if (request.tool === 'list') {
      const found = [...base.files.keys()].filter(path => path.toLowerCase().includes(query.toLowerCase()));
      return { total: found.length, chemins: found.slice(0, 150) };
    }
    if (request.tool === 'search') {
      if (!query.trim() || query.includes('\n')) throw new Error('Recherche vide ou sur plusieurs lignes.');
      const found = await search(base, query);
      return { total: found.length, occurrences: found.slice(0, 40) };
    }
    if (request.tool === 'usages') {
      const index = indexes.get(base);
      if (!index) throw new Error('Index du code indisponible pour ce dépôt : utilise search.');
      if (!query.trim()) throw new Error('Indique le nom du symbole dans query.');
      const found = await symbolUsages(index, base, query.trim(), String(request.path || '').replace(/^\.\//, ''));
      if (!found.définitions.length) throw new Error('Aucune définition de ce nom au niveau d’un module : utilise search.');
      return found;
    }
    if (request.tool !== 'read') throw new Error('Outil inconnu.');
    const path = String(request.path || '').replace(/^\.\//, '');
    if (!base.files.has(path)) throw new Error('Fichier absent ou hors périmètre.');
    const content = await text(base, path);
    if (content === null) throw new Error('Fichier non textuel ou trop volumineux.');
    const lines = content.split('\n');
    const first = Number.isSafeInteger(request.line) ? Math.min(Math.max(1, request.line!), lines.length) : 1;
    const body = numbered(lines.slice(first - 1, first - 1 + readLines), first).slice(0, readChars);
    return { path: label(base, path), lignes: lines.length, texte: body };
  }

  return {
    overview, changes, targeted,
    requests: limit.requests,
    rounds: bases.length ? size > largeDiff || reviewer.cli === 'ollama' ? 1 : 2 : 0,
    consulted: () => [...consulted],
    async explore(requests: unknown) {
      const results = [];
      for (const [index, request] of (Array.isArray(requests) ? requests : []).entries()) {
        const asked: Record<string, any> = { tool: request?.tool, repo: request?.repo, path: request?.path, query: request?.query, line: request?.line };
        for (const key of ['tool', 'repo', 'path', 'query']) if (typeof asked[key] === 'string') asked[key] = asked[key].slice(0, 230);
        let result;
        try {
          if (index >= limit.requests) throw new Error('Limite de ' + limit.requests + ' demandes par étape.');
          result = await answer(request);
          const size = JSON.stringify(result).length;
          if (size > budget) throw new Error('Budget de lecture épuisé.');
          budget -= size;
          if ('path' in result) consulted.add(result.path);
        } catch (error) {
          result = { erreur: errorMessage(error).slice(0, 200) };
        }
        results.push({ demande: asked, résultat: result });
        if (index >= limit.requests) break;
      }
      return results.length ? results : [{ résultat: { erreur: 'Aucune demande de lecture.' } }];
    },
  };
}
