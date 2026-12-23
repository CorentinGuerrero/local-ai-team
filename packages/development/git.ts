import { mkdir, mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { command } from '../core/process.js';

/** A file of a commit, as listed by git. */
export interface BlobInfo { mode: string; hash: string; size: number }
/** A repository at the commit a mission starts from. */
export type RepoBase = Awaited<ReturnType<typeof repoBase>>;
export type Repository = Pick<import('../core/types.js').Repo, 'id' | 'name' | 'path'> & {
  revision?: { sha: string; branch?: string; origin?: string };
  test?: import('../core/types.js').TestConfig;
};
interface Revision {
  bases: (Repository & {
    sha: string; branch?: string; origin?: string;
    originalBase?: string; commitParent?: string;
    files: ReadonlyMap<string, { mode?: string }>;
  })[];
  changes: { repo: string; path: string; content: string | null; mode?: string }[];
}


export const revisionPattern = /^[a-f0-9]{40,64}$/;
export const namePattern = /^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*$/;
export const maxFiles = 16;
export const maxFileBytes = 18_000;
export const maxDiffBytes = 200_000;

export const diffBytes = (patches: { oversized?: number; diff?: string }[]) => patches.reduce((sum, patch) => sum + (patch.oversized || Buffer.byteLength(patch.diff || '')), 0);

export function localGit(path: string, args: string[], options: import('../core/types.js').CommandOptions = {}) {
  return command('git', ['-C', path, '-c', 'core.hooksPath=/dev/null', ...args], {
    ...options, env: { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', ...options.env },
  });
}

export function githubOrigin(url: string) {
  const match = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/\s]+\/[^/\s]+)\/?$/i.exec(url.trim());
  const repo = match?.[1].replace(/\.git$/i, '');
  return repo && namePattern.test(repo) ? repo : '';
}

async function repoRevision(repo: Repository) {
  const headRef = await localGit(repo.path, ['symbolic-ref', 'HEAD']).then(text => text.trim()).catch(() => '');
  const branch = headRef.startsWith('refs/heads/') ? headRef.slice('refs/heads/'.length) : '';
  const [sha, origin] = await Promise.all([
    localGit(repo.path, ['rev-parse', branch ? 'refs/heads/' + branch : 'HEAD']).then(text => text.trim()),
    localGit(repo.path, ['config', '--get', 'remote.origin.url']).then(githubOrigin).catch(() => ''),
  ]);
  if (!revisionPattern.test(sha)) throw new Error('Commit de départ invalide pour ' + repo.name + '.');
  return { sha, branch, origin };
}

export async function repoBase(repo: Repository) {
  const { sha, branch, origin } = repo.revision || await repoRevision(repo);
  const list = await localGit(repo.path, ['ls-tree', '-rlz', sha], { maxBytes: 64_000_000 });
  const files = new Map<string, BlobInfo>();
  const blocked = new Set<string>();
  for (const entry of list.split('\0')) {
    if (!entry) continue;
    const name = entry.slice(entry.indexOf('\t') + 1);
    const match = /^(100644|100755) blob ([a-f0-9]+) +(\d+)\t/.exec(entry);
    if (match && validPath(name)) files.set(name, { mode: match[1], hash: match[2], size: Number(match[3]) });
    else blocked.add(name);
  }
  return { ...repo, sha, branch, origin, files, blocked };
}

export function validPath(path: unknown): path is string {
  return typeof path === 'string' && path.length <= 230 &&
    path.split('/').every(part => /^[\p{L}\p{N}_.@ +()-]+$/u.test(part) && !['.', '..', '.git'].includes(part.toLowerCase())) &&
    !/(^|\/)(\.env(?:\.|$)|[^/]*\.(?:pem|p12|pfx|key)$)/i.test(path);
}

// Revision repositories are bare copies kept for publication. Remove the ones no
// task still needs, otherwise every attempt leaves a full object store on disk.
export async function pruneRevisions(revisionsDir: string, keepPaths: Iterable<string>, { olderThan = Infinity } = {}) {
  const keep = new Set([...keepPaths].map(path => resolve(path, '..')));
  const entries = await readdir(revisionsDir, { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const removed = [];
  for (const entry of entries) {
    const path = join(revisionsDir, entry.name);
    if (!entry.isDirectory() || !entry.name.startsWith('revision-') || keep.has(path)) continue;
    if (Number.isFinite(olderThan) && (await stat(path)).mtimeMs >= olderThan) continue;
    await rm(path, { recursive: true, force: true });
    removed.push(path);
  }
  return removed;
}

export async function prepareRevision(task: { title: string }, result: Revision, revisionsDir: string) {
  await mkdir(revisionsDir, { recursive: true, mode: 0o700 });
  const revision = await mkdtemp(join(revisionsDir, 'revision-'));
  try {
    const patches = [];
    for (const base of result.bases) {
      const changes = result.changes.filter(entry => entry.repo === base.id);
      if (!changes.length && !base.originalBase) continue;
      const path = join(revision, 'repo-' + patches.length);
      await mkdir(path, { mode: 0o700 });
      await localGit(path, ['init', '--bare', '--quiet']);
      await localGit(path, ['fetch', '--no-tags', '--quiet', base.path, base.sha], { timeout: 120_000 });
      await localGit(path, ['read-tree', base.sha]);
      const original = base.originalBase || base.sha;
      for (const entry of changes) {
        if (entry.content === null) {
          // --force-remove needs a work tree, which a bare repository does not have; mode 0 removes the entry.
          await localGit(path, ['update-index', '-z', '--index-info'], { input: '0 ' + '0'.repeat(original.length) + '\t' + entry.path + '\0' });
          continue;
        }
        const blob = (await localGit(path, ['hash-object', '-w', '--stdin'], { input: entry.content })).trim();
        const mode = entry.mode || base.files.get(entry.path)?.mode || '100644';
        await localGit(path, ['update-index', '--add', '--cacheinfo', mode + ',' + blob + ',' + entry.path]);
      }
      const tree = (await localGit(path, ['write-tree'])).trim();
      const sha = (await localGit(path, ['-c', 'user.name=Local AI Team', '-c', 'user.email=local-ai-team@users.noreply.github.com', 'commit-tree', tree, '-p', base.commitParent || original, '-m', task.title])).trim();
      await localGit(path, ['update-ref', 'refs/heads/proposition', sha]);
      const diff = await localGit(path, ['-c', 'color.ui=never', 'diff', '--no-ext-diff', '--no-textconv', original, sha, '--'], { maxBytes: 20_000_000 });
      if (!diff.trim()) {
        await rm(path, { recursive: true, force: true });
        continue;
      }
      const names = await localGit(path, ['diff', '--name-only', '--no-renames', '-z', original, sha, '--']);
      patches.push({ id: base.id, name: base.name, origin: base.origin, branch: base.branch, base: original, sha, diff, path, files: names.split('\0').filter(Boolean) });
    }
    if (!patches.length) throw new Error('La proposition ne contient plus de modification par rapport au commit de départ.');
    const size = diffBytes(patches);
    // The revision is kept, so the developer can reduce this work instead of starting over.
    if (size > maxDiffBytes) throw Object.assign(new Error('Le diff fait ' + size + ' octets, pour une limite de ' + maxDiffBytes +
      '. Le travail est conservé : relance la mission pour que le développeur le réduise, ou découpe-la.'),
    { oversized: patches.map(patch => ({ ...patch, diff: patch.diff.slice(0, 60_000), oversized: size })) });
    return patches;
  } catch (error) {
    if (!(error instanceof Error && 'oversized' in error && error.oversized)) await rm(revision, { recursive: true, force: true });
    throw error;
  }
}

/** Starts from the work branch chosen in the workflow: its GitHub head, or the local branch of a repository without remote. */
async function checkoutWorkBranch(repo: Repository, baseDirectory: string, workBranch: string) {
  const ref = 'refs/heads/' + workBranch;
  await localGit(repo.path, ['check-ref-format', ref]).catch(() => { throw new Error('Nom de branche de travail invalide pour ' + repo.name + '.'); });
  const originUrl = (await localGit(repo.path, ['remote', 'get-url', 'origin']).catch(() => '')).trim();
  if (!originUrl) {
    const sha = (await localGit(repo.path, ['rev-parse', '--verify', '--quiet', ref]).catch(() => '')).trim();
    if (!revisionPattern.test(sha)) throw new Error('La branche de travail « ' + workBranch + ' » n’existe pas dans ' + repo.name + '. La mission est arrêtée.');
    return { ...repo, revision: { sha, branch: workBranch, origin: '' } };
  }
  const label = repo.name + ' · ' + workBranch;
  const source = /^[^/]+:/.test(originUrl) ? originUrl : resolve(repo.path, originUrl);
  const refs = await command('git', ['-C', repo.path, 'ls-remote', '--refs', '--', source, ref], { timeout: 30_000 })
    .catch(() => { throw new Error('Impossible de vérifier la branche de travail de ' + label + '. Vérifie la connexion et les droits Git.'); });
  const remoteSha = refs.split('\n').map(line => line.split('\t')).find(([, name]) => name === ref)?.[0];
  if (!remoteSha || !revisionPattern.test(remoteSha)) {
    throw new Error('La branche de travail « ' + workBranch + ' » n’existe pas sur GitHub pour ' + repo.name + '. La mission est arrêtée : crée la branche ou change le réglage du workflow.');
  }
  await mkdir(baseDirectory, { recursive: true, mode: 0o700 });
  const path = await mkdtemp(join(baseDirectory, 'base-'));
  try {
    await localGit(path, ['init', '--bare', '--quiet']);
    await command('git', ['-C', path, 'fetch', '--quiet', '--no-tags', '--', source, ref], { timeout: 90_000 })
      .catch(() => { throw new Error('Impossible de récupérer la branche de travail de ' + label + '.'); });
    const fetched = (await localGit(path, ['rev-parse', 'FETCH_HEAD'])).trim();
    return { ...repo, path, revision: { sha: fetched, branch: workBranch, origin: githubOrigin(originUrl) } };
  } catch (error) {
    await rm(path, { recursive: true, force: true });
    throw error;
  }
}

export async function checkoutBranch(repo: Repository, baseDirectory: string, workBranch = '') {
  if (workBranch) return checkoutWorkBranch(repo, baseDirectory, workBranch);
  const revision = await repoRevision(repo);
  const { sha, branch } = revision;
  const git = (...args: string[]) => command('git', ['-C', repo.path, ...args], { timeout: 30_000 });
  const [originUrl, trackedRemote, trackedRef] = await Promise.all([
    git('remote', 'get-url', 'origin').then(text => text.trim()).catch(() => ''),
    branch ? git('config', '--get', 'branch.' + branch + '.remote').then(text => text.trim()).catch(() => '') : '',
    branch ? git('config', '--get', 'branch.' + branch + '.merge').then(text => text.trim()).catch(() => '') : '',
  ]);
  if (!branch && originUrl) throw new Error('Le dépôt ' + repo.name + ' est en HEAD détachée. Sélectionne une branche avant de relancer la mission.');
  if (!branch || trackedRemote === '.' || (!trackedRemote && !originUrl)) return { ...repo, revision };

  const remote = trackedRemote || 'origin';
  const ref = trackedRef || 'refs/heads/' + branch;
  const label = repo.name + ' · ' + remote + '/' + ref.replace(/^refs\/heads\//, '');
  const url = remote === 'origin' && originUrl ? originUrl : await git('remote', 'get-url', '--', remote)
    .then(text => text.trim()).catch(() => { throw new Error('Remote introuvable pour ' + label + '.'); });
  const refs = await git('ls-remote', '--refs', '--', remote, ref)
    .catch(() => { throw new Error('Impossible de vérifier la branche distante de ' + label + '. Vérifie la connexion et les droits Git.'); });
  const remoteSha = refs.split('\n').map(line => line.split('\t')).find(([, name]) => name === ref)?.[0];
  if (!remoteSha) {
    if (trackedRef) throw new Error('Branche distante introuvable pour ' + label + '. Vérifie la branche suivie.');
    return { ...repo, revision };
  }
  await localGit(repo.path, ['check-ref-format', ref]);
  if (!ref.startsWith('refs/heads/') || !revisionPattern.test(remoteSha)) throw new Error('Branche distante invalide pour ' + label + '.');
  const remoteRevision = { sha: remoteSha, branch: ref.slice('refs/heads/'.length), origin: githubOrigin(url) };
  if (remoteSha === sha) return { ...repo, revision: remoteRevision };

  await mkdir(baseDirectory, { recursive: true, mode: 0o700 });
  const path = await mkdtemp(join(baseDirectory, 'base-'));
  try {
    await localGit(path, ['init', '--bare', '--quiet']);
    const source = /^[^/]+:/.test(url) ? url : resolve(repo.path, url);
    await command('git', ['-C', path, 'fetch', '--quiet', '--no-tags', '--', source, ref], { timeout: 90_000 })
      .catch(() => { throw new Error('Impossible de récupérer la branche distante de ' + label + '.'); });
    const fetched = (await localGit(path, ['rev-parse', 'FETCH_HEAD'])).trim();
    await localGit(path, ['fetch', '--no-tags', '--quiet', repo.path, sha], { timeout: 90_000 });
    try {
      await localGit(path, ['merge-base', '--is-ancestor', sha, fetched]);
    } catch {
      throw new Error('La branche locale de ' + label + ' contient des commits absents de la branche distante. Synchronise les historiques avant de relancer la mission.');
    }
    return { ...repo, path, revision: { ...remoteRevision, sha: fetched } };
  } catch (error) {
    await rm(path, { recursive: true, force: true });
    throw error;
  }
}
