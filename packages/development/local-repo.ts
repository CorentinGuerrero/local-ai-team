// Repositories created by Local AI Team, and delivery into a repository without GitHub.
import type { Patch } from '../core/types.js';
import { asError } from '../core/errors.js';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { githubOrigin, localGit, revisionPattern } from './git.js';
import { command } from '../core/process.js';

export const repoNamePattern = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;

/** Folder where new repositories go when the person does not choose one. */
export const projectsDir = (env = process.env) => env.LOCAL_AI_TEAM_PROJECTS_DIR || join(homedir(), 'LocalAITeam');

/** A repository name GitHub accepts, from a project name: "Mon Projet !" becomes "mon-projet". */
export function repoSlug(name: string) {
  return String(name || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 100);
}

// The first commit: missions always start from a commit, so a repository is never left empty. The stack is
// left to the team: the first objective chooses it from the description (see isFreshRepo).
function starterFiles(name: string, description: string) {
  return {
    'README.md': '# ' + name + '\n' + (description ? '\n' + description.trim() + '\n' : ''),
    '.gitignore': ['.DS_Store', '.env', '.env.*', '*.log'].join('\n') + '\n',
  };
}

/** Files of a repository that has only its first commit: the team still has to choose its stack. */
export const starterPaths = ['README.md', '.gitignore'];
export const isFreshRepo = (paths: string[]) => paths.every(path => starterPaths.includes(path));

// What the team is told about a fresh repository: choose the stack, then build the smallest working base.
export const freshRepoGuidance = {
  plan: 'Le dépôt est neuf : il ne contient que son README. Choisis la stack la plus simple adaptée à la description du projet (langage, framework si besoin, outil de test) ' +
    'et justifie ce choix en une phrase. La première tâche crée la structure minimale du projet avec un premier test et la commande pour le lancer. ' +
    'Préfère les outils fournis avec le langage aux dépendances externes. Si un choix dépend de la personne (langage imposé, hébergement), pose la question.',
  develop: 'Le dépôt est neuf : il ne contient que son README. Crée la structure minimale du projet dans la stack du brief, ou à défaut la plus simple adaptée au projet, ' +
    'avec un premier test qui passe et le fichier de configuration standard du langage (package.json, pyproject.toml, pom.xml, go.mod ou Cargo.toml) qui permet de le lancer. ' +
    'Préfère les outils fournis avec le langage aux dépendances externes. Celles que tu déclares sont installées avant les tests, sans leurs scripts d’installation : ' +
    'en Node dans package.json, en Python dans requirements.txt.',
};

// The person's Git identity signs the first commit; Local AI Team's own when Git has none.
async function identity() {
  const read = (key: string) => command('git', ['config', '--get', key]).then(text => text.trim(), () => '');
  const [name, email] = await Promise.all([read('user.name'), read('user.email')]);
  return name && email ? { name, email } : { name: 'Local AI Team', email: 'local-ai-team@users.noreply.github.com' };
}

/**
 * Creates `parent/name` with a first commit on main, and optionally a private GitHub repository it is pushed to.
 * The folder must not exist; it is removed again if anything fails, so a failure leaves nothing behind.
 * Returns the path and, with GitHub, the `owner/name` origin.
 */
export async function createRepository({ parent, name, description = '', github = false }: { parent: string; name: string; description?: string; github?: boolean }) {
  if (!repoNamePattern.test(name)) throw new Error('Nom de dépôt invalide : lettres, chiffres, point, tiret ou tiret bas, sans espace.');
  const path = join(parent, name);
  await mkdir(parent, { recursive: true, mode: 0o700 });
  try {
    await mkdir(path, { mode: 0o700 });
  } catch (caught) {
    const error = asError(caught);
    if (error.code === 'EEXIST') throw new Error('Le dossier ' + path + ' existe déjà. Choisis un autre nom ou un autre emplacement.');
    throw new Error('Impossible de créer le dossier ' + path + ' : ' + error.message);
  }
  try {
    await localGit(path, ['init', '--quiet', '--initial-branch=main']);
    for (const [file, content] of Object.entries(starterFiles(name, description))) {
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
export async function deliverLocally(repoPath: string, patch: Patch) {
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

/**
 * Links a local repository to GitHub afterwards: a new private repository created with gh, or an existing
 * empty one given by its URL. The current branch is pushed and becomes the GitHub default branch.
 * On failure the remote is removed again, so the repository stays local as before.
 */
export async function linkGithub(path: string, { name, url = '' }: { name: string; url?: string }) {
  if (await localGit(path, ['config', '--get', 'remote.origin.url']).then(() => true, () => false)) {
    throw new Error('Ce dépôt a déjà un remote origin.');
  }
  const branch = (await localGit(path, ['symbolic-ref', '--quiet', '--short', 'HEAD']).catch(() => '')).trim();
  if (!branch) throw new Error('Place le dépôt sur une branche avant de le relier à GitHub.');
  if (!url) {
    if (!repoNamePattern.test(name)) throw new Error('Nom de dépôt invalide : lettres, chiffres, point, tiret ou tiret bas, sans espace.');
    await command('gh', ['repo', 'create', name, '--private', '--source', path, '--remote', 'origin', '--push'], { cwd: path, timeout: 120_000 })
      .catch(async error => {
        await localGit(path, ['remote', 'remove', 'origin']).catch(() => {});
        throw new Error('La création du dépôt GitHub a échoué : ' + error.message + ' Vérifie gh auth status.');
      });
  } else {
    const origin = githubOrigin(url);
    if (!origin) throw new Error('Indique une URL de dépôt github.com valide.');
    await localGit(path, ['remote', 'add', 'origin', 'https://github.com/' + origin + '.git']);
    await localGit(path, ['-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential',
      'push', '--quiet', '--set-upstream', 'origin', branch], { timeout: 120_000 }).catch(async error => {
      await localGit(path, ['remote', 'remove', 'origin']).catch(() => {});
      throw new Error('L’envoi vers ' + origin + ' a échoué. Le dépôt GitHub doit exister et être vide : ' + error.message);
    });
  }
  const origin = githubOrigin(await localGit(path, ['config', '--get', 'remote.origin.url']).then(text => text.trim(), () => ''));
  if (!origin) throw new Error('Le dépôt a été relié à GitHub, mais son adresse est illisible.');
  return origin;
}
