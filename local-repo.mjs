// Repositories created by Local AI Team, and delivery into a repository without GitHub.
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { githubOrigin, localGit, revisionPattern } from './git.mjs';
import { command } from './process.mjs';

export const repoNamePattern = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;

/** Folder where new repositories go when the person does not choose one. */
export const projectsDir = (env = process.env) => env.LOCAL_AI_TEAM_PROJECTS_DIR || join(homedir(), 'LocalAITeam');

/** A repository name GitHub accepts, from a project name: "Mon Projet !" becomes "mon-projet". */
export function repoSlug(name) {
  return String(name || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 100);
}

export const starterStacks = { none: 'Aucune', node: 'Node.js' };

// The first commit: missions always start from a commit, so a repository is never left empty.
function starterFiles(name, description, stack) {
  const files = {
    'README.md': '# ' + name + '\n' + (description ? '\n' + description.trim() + '\n' : ''),
    '.gitignore': ['.DS_Store', '.env', '.env.*', '*.log', ...(stack === 'node' ? ['node_modules/', 'coverage/'] : [])].join('\n') + '\n',
  };
  if (stack === 'node') {
    files['package.json'] = JSON.stringify({ name: repoSlug(name) || 'projet', version: '0.1.0', private: true, type: 'module', scripts: { test: 'node --test' } }, null, 2) + '\n';
    files['test/projet.test.mjs'] = "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\n\ntest('le projet démarre', () => {\n  assert.ok(true);\n});\n";
  }
  return files;
}

// The person's Git identity signs the first commit; Local AI Team's own when Git has none.
async function identity() {
  const read = key => command('git', ['config', '--get', key]).then(text => text.trim(), () => '');
  const [name, email] = await Promise.all([read('user.name'), read('user.email')]);
  return name && email ? { name, email } : { name: 'Local AI Team', email: 'local-ai-team@users.noreply.github.com' };
}

/**
 * Creates `parent/name` with a first commit on main, and optionally a private GitHub repository it is pushed to.
 * The folder must not exist; it is removed again if anything fails, so a failure leaves nothing behind.
 * Returns the path and, with GitHub, the `owner/name` origin.
 */
export async function createRepository({ parent, name, description = '', stack = 'none', github = false }) {
  if (!repoNamePattern.test(name)) throw new Error('Nom de dépôt invalide : lettres, chiffres, point, tiret ou tiret bas, sans espace.');
  if (!Object.hasOwn(starterStacks, stack)) throw new Error('Stack de départ inconnue.');
  const path = join(parent, name);
  await mkdir(parent, { recursive: true, mode: 0o700 });
  try {
    await mkdir(path, { mode: 0o700 });
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('Le dossier ' + path + ' existe déjà. Choisis un autre nom ou un autre emplacement.');
    throw new Error('Impossible de créer le dossier ' + path + ' : ' + error.message);
  }
  try {
    await localGit(path, ['init', '--quiet', '--initial-branch=main']);
    for (const [file, content] of Object.entries(starterFiles(name, description, stack))) {
      await mkdir(join(path, file, '..'), { recursive: true });
      await writeFile(join(path, file), content);
    }
    const { name: author, email } = await identity();
    await localGit(path, ['add', '--all']);
    await localGit(path, ['-c', 'user.name=' + author, '-c', 'user.email=' + email, 'commit', '--quiet', '-m', 'Création du projet']);
    if (!github) return { path, origin: '' };
    await command('gh', ['repo', 'create', name, '--private', '--source', path, '--remote', 'origin', '--push'], { cwd: path, timeout: 120_000 })
      .catch(error => { throw new Error('La création du dépôt GitHub a échoué : ' + error.message + ' Vérifie gh auth status.'); });
    const origin = githubOrigin(await localGit(path, ['config', '--get', 'remote.origin.url']).then(text => text.trim(), () => ''));
    if (!origin) throw new Error('Le dépôt GitHub a été créé, mais son adresse est illisible.');
    return { path, origin };
  } catch (error) {
    await rm(path, { recursive: true, force: true });
    throw error;
  }
}

/**
 * Delivers a validated proposal into a repository without GitHub: its branch moves forward to the reviewed
 * commit, like a merged pull request. Only a fast-forward is allowed, so nothing written since is lost; a
 * repository that moved on, or local edits in the way, stop the delivery with an explanation.
 * Returns the outcome recorded on the mission. Running it again after success changes nothing.
 */
export async function deliverLocally(repoPath, patch) {
  if (!revisionPattern.test(patch.sha) || !revisionPattern.test(patch.base) || !patch.branch) throw new Error('Proposition locale invalide.');
  const head = await localGit(repoPath, ['symbolic-ref', '--quiet', 'HEAD']).then(text => text.trim(), () => '');
  if (head !== 'refs/heads/' + patch.branch) throw new Error('Place le dépôt ' + repoPath + ' sur sa branche ' + patch.branch + ' pour intégrer la proposition.');
  const current = (await localGit(repoPath, ['rev-parse', 'HEAD'])).trim();
  const outcome = { state: 'merged', sha: patch.sha, head: patch.sha, local: true };
  if (current === patch.sha) return outcome;
  if (current !== patch.base) throw new Error('La branche ' + patch.branch + ' a avancé depuis la proposition. Relance la mission pour repartir du dernier commit.');
  await localGit(repoPath, ['fetch', '--no-tags', '--quiet', patch.path, patch.sha]);
  await localGit(repoPath, ['merge', '--ff-only', '--quiet', patch.sha]).catch(error => {
    throw new Error('Git a refusé l’intégration, sans doute à cause de modifications locales non enregistrées : ' + error.message);
  });
  return outcome;
}
