import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { command } from './process.mjs';
import { localGit, namePattern, repoBase, revisionPattern, validPath } from './git.mjs';

// What a reviewer may read around the diff. Local models get less, their context window being small.
const limits = {
  default: { rounds: 4, requests: 6, paths: 550, context: 100_000, file: 60_000, exploration: 100_000 },
  ollama: { rounds: 2, requests: 3, paths: 150, context: 8_000, file: 6_000, exploration: 8_000 },
};
const readLines = 250;
const readChars = 12_000;

// Documentation comes after the code when the context is full.
const prose = path => /\.(?:md|mdx|txt|rst|adoc)$/i.test(path);
const numbered = (lines, first) => lines.map((line, index) => (first + index) + '\t' + line).join('\n');

async function text(base, path) {
  const info = base.files.get(path);
  if (!info || info.size > 256_000) return null;
  const content = await localGit(base.path, ['cat-file', 'blob', info.hash]);
  return content.includes('\0') || content.includes('�') ? null : content;
}

// Exact text occurrences at the reviewed commit, limited to the files a reviewer may read.
async function search(base, query) {
  let output;
  try {
    output = await localGit(base.path, ['grep', '-z', '-n', '-I', '-F', '--no-color', '--full-name', '--no-textconv', '-e', query, base.sha, '--'],
      { timeout: 15_000, maxBytes: 4_000_000 });
  } catch (error) {
    // git grep exits with 1 and no message when nothing matches.
    if (/a terminé avec le code 1\.$/.test(error.message)) return [];
    throw error;
  }
  return output.split('\n').flatMap(entry => {
    const [name, line, content] = entry.split('\0');
    const path = name.slice(base.sha.length + 1);
    return content !== undefined && base.files.has(path) ? [{ path, line: Number(line), content: content.trim().slice(0, 200) }] : [];
  });
}

// Files naming a modified file as a path segment, e.g. in an import, with or without its extension.
async function references(base, path) {
  const stem = posix.basename(path).replace(/\.[^.]+$/, '');
  if (!stem) return [];
  const named = new RegExp('/' + stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\p{L}\\p{N}_-])', 'u');
  const found = await search(base, '/' + stem).catch(() => []);
  return [...new Set(found.filter(item => item.path !== path && named.test(item.content)).map(item => item.path))].slice(0, 20);
}

// Fetches the reviewed commit of an existing pull request without touching the user's clone.
export async function checkoutPull(pull, directory) {
  if (!namePattern.test(pull.origin) || !revisionPattern.test(pull.sha) || !/^[1-9]\d*$/.test(String(pull.number))) throw new Error('Commit de PR invalide.');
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

/**
 * Read-only view of the repositories at the reviewed commits: a starting context, and bounded
 * list, read and search requests. Nothing is executed and no working copy is created.
 */
export async function reviewContext(reviewer, patches) {
  const limit = reviewer.cli === 'ollama' ? limits.ollama : limits.default;
  const bases = [];
  const overview = [];
  // Only files whose content the reviewer received in full or in part.
  const consulted = new Set();
  const label = (base, path) => (patches.length > 1 ? base.name + ' · ' : '') + path;
  let left = limit.context;
  for (const patch of patches) {
    let base;
    try {
      if (!patch.path) throw new Error('Sources indisponibles.');
      base = await repoBase({ id: patch.name, name: patch.name, path: patch.path, revision: { sha: patch.sha, branch: '', origin: '' } });
    } catch {
      overview.push({ dépôt: patch.name, commit: patch.sha, sources: 'indisponibles, seul le diff est fourni' });
      continue;
    }
    bases.push(base);
    const changed = (patch.files || []).filter(path => validPath(path));
    const setup = [...base.files.keys()].filter(path => path === 'package.json' || /^\.github\/workflows\/[^/]+\.ya?ml$/.test(path)).slice(0, 5);
    const files = [];
    const omitted = [];
    for (const path of new Set([...setup, ...changed.filter(path => !prose(path)), ...changed.filter(prose)])) {
      if (!base.files.has(path)) continue;
      const content = await text(base, path);
      const body = content === null ? null : numbered(content.split('\n'), 1);
      if (body === null || body.length > limit.file || body.length > left) {
        omitted.push(path);
        continue;
      }
      left -= body.length;
      files.push({ path, contenu: body });
      consulted.add(label(base, path));
    }
    const users = {};
    for (const path of changed) users[path] = await references(base, path);
    overview.push({ dépôt: patch.name, commit: patch.sha, nombreDeFichiers: base.files.size, arborescence: [...base.files.keys()].slice(0, limit.paths),
      fichiers: files, fichiersNonJoints: omitted, fichiersQuiCitentLesModifiés: users });
  }
  let budget = limit.exploration;

  async function answer(request) {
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
    if (request.tool !== 'read') throw new Error('Outil inconnu.');
    const path = String(request.path || '').replace(/^\.\//, '');
    if (!base.files.has(path)) throw new Error('Fichier absent ou hors périmètre.');
    const content = await text(base, path);
    if (content === null) throw new Error('Fichier non textuel ou trop volumineux.');
    const lines = content.split('\n');
    const first = Number.isSafeInteger(request.line) ? Math.min(Math.max(1, request.line), lines.length) : 1;
    const body = numbered(lines.slice(first - 1, first - 1 + readLines), first).slice(0, readChars);
    return { path: label(base, path), lignes: lines.length, texte: body };
  }

  return {
    overview,
    rounds: bases.length ? limit.rounds : 0,
    consulted: () => [...consulted],
    async explore(requests) {
      const results = [];
      for (const [index, request] of (Array.isArray(requests) ? requests : []).entries()) {
        const asked = { tool: request?.tool, repo: request?.repo, path: request?.path, query: request?.query, line: request?.line };
        for (const key of ['tool', 'repo', 'path', 'query']) if (typeof asked[key] === 'string') asked[key] = asked[key].slice(0, 230);
        let result;
        try {
          if (index >= limit.requests) throw new Error('Limite de ' + limit.requests + ' demandes par étape.');
          result = await answer(request);
          const size = JSON.stringify(result).length;
          if (size > budget) throw new Error('Budget de lecture épuisé.');
          budget -= size;
          if (result.path) consulted.add(result.path);
        } catch (error) {
          result = { erreur: error.message.slice(0, 200) };
        }
        results.push({ demande: asked, résultat: result });
        if (index >= limit.requests) break;
      }
      return results.length ? results : [{ résultat: { erreur: 'Aucune demande de lecture.' } }];
    },
  };
}
