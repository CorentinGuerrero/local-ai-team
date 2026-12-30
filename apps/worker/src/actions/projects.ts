import type { ActionContext, ActionInput, Repo, Services } from '../../../../packages/core/types.js';
import { asError, errorMessage } from '../../../../packages/core/errors.js';
import { hasDev, isAssistant, parseModules } from '../../../../packages/core/project-modules.js';
import { randomUUID } from 'node:crypto';
import { rm, mkdir, rmdir } from 'node:fs/promises';
import { basename, isAbsolute, join } from 'node:path';
import { diagnostics } from '../../../../packages/development/diagnostics.js';
import { gitRoot } from '../../../../packages/agents/runner.js';
import { githubOrigin } from '../../../../packages/development/git.js';
import { command } from '../../../../packages/core/process.js';
import { localGit } from '../../../../packages/development/git.js';
import { createRepository, linkGithub, projectsDir, repoSlug } from '../../../../packages/development/local-repo.js';

// A repository created by Local AI Team, as recorded on the project: local until it has a GitHub origin.
async function newRepository(parent: string, name: string, description: string, input: ActionInput) {
  const created = await createRepository({ parent, name, description, github: input.github === 'on' });
  // `created` lets the tests detected later run on this machine: the person asked Local AI Team for this repository.
  return { path: created.path, record: { name: created.origin || name, path: created.path, created: true, ...(created.origin ? {} : { local: true }) } };
}

// A folder without remote is delivered on its own branch, like a repository created here, and can be linked to GitHub later.
const withoutRemote = async (path: string) => await localGit(path, ['remote']).then(text => !text.trim(), () => false) ? { local: true } : {};

export function projectsActions({ serverMode, clean, required, commit, belongs, getState, releaseRevisions, memoryPath, journalPath, clearMemory, automationPolls, activeTask, tick }: Pick<Services, 'clean' | 'required' | 'commit' | 'belongs' | 'getState' | 'releaseRevisions' | 'memoryPath' | 'journalPath' | 'clearMemory' | 'automationPolls' | 'activeTask' | 'tick'> & { serverMode: boolean }) {
  return {
    async chooseFolder({ reply }: ActionContext) {
      if (serverMode) throw new Error('La sélection de dossier est désactivée en mode serveur. Saisis le chemin sur le serveur.');
      if (process.platform !== 'darwin') throw new Error('La sélection de dossier est disponible sur macOS. Saisis le chemin manuellement.');
      try {
        const path = await command('osascript', ['-e', 'POSIX path of (choose folder with prompt "Choisis un dossier")'], { timeout: 600_000 });
        return reply(200, { path: path.trim() });
      } catch (error) {
        if (/\(-128\)/.test(errorMessage(error))) return reply(200, { cancelled: true });
        throw new Error('Impossible de sélectionner un dossier : ' + errorMessage(error));
      }
    },
    async project({ input, reply, project }: ActionContext) {
      const name = required(input.name, 'Le nom du projet');
      const description = clean(input.description, 500);
      const projectId = project && input.id === project.id ? project.id : randomUUID();
      const editing = projectId === project?.id;
      if (editing && isAssistant(project)) throw new Error('L’assistant personnel est géré séparément.');
      const modules = parseModules(input.modules ?? (editing ? project.modules : ['dev']));
      const disablingDev = editing && hasDev(project) && !modules.includes('dev');
      if (disablingDev) {
        const { tasks, runs, inbox } = getState();
        if (automationPolls.has(projectId) ||
          tasks.some(task => task.project === projectId && task.status !== 'queued' && activeTask(task)) ||
          runs.some(run => run.project === projectId && run.status === 'running' && (run.module ?? 'dev') === 'dev') ||
          inbox.some(item => item.project === projectId && (item.issue?.state === 'sending' || item.issueDrafts?.some(draft => draft.state === 'sending')))) {
          throw new Error('Attends la fin des actions Dev en cours avant de désactiver le module.');
        }
      }
      let repo: Repo | undefined;
      let clonedPath;
      let createdPath;
      if (!editing && input.source === 'new') {
        // A new repository made by Local AI Team: a folder, Git and a first commit, and GitHub if asked.
        if (!modules.includes('dev')) throw new Error('La création d’un dépôt requiert le module Dev.');
        const parent = clean(input.sourcePath, 1000) || projectsDir();
        if (!isAbsolute(parent)) throw new Error('Indique un chemin absolu vers un dossier.');
        const created = await newRepository(parent, clean(input.repoName, 100) || repoSlug(name), description, input);
        createdPath = created.path;
        repo = { id: randomUUID(), project: projectId, ...created.record };
      } else if (!editing && input.source && input.source !== 'none') {
        if (!modules.includes('dev')) throw new Error('L’association de dépôts requiert le module Dev.');
        const path = required(input.sourcePath, 'Le chemin du dossier', 1000);
        if (!isAbsolute(path)) throw new Error('Indique un chemin absolu vers un dossier.');
        if (input.source === 'local') {
          const gitPath = await gitRoot(path).catch(() => { throw new Error('Aucun dépôt Git lisible à ce chemin.'); });
          repo = { id: randomUUID(), project: projectId, name: basename(gitPath), path: gitPath, ...await withoutRemote(gitPath) };
        } else if (input.source === 'github') {
          const url = required(input.githubUrl, 'L’URL GitHub', 500);
          const origin = githubOrigin(url);
          if (!origin) throw new Error('Indique une URL de dépôt github.com valide.');
          clonedPath = join(path, origin.split('/')[1]);
          try {
            await mkdir(clonedPath, { mode: 0o700 });
          } catch (caught) {
            const error = asError(caught);
            if (error.code === 'EEXIST') throw new Error('Le dossier ' + clonedPath + ' existe déjà. Choisis un autre emplacement.');
            throw new Error('Impossible de créer le dossier ' + clonedPath + ' : ' + error.message);
          }
          try {
            await command('git', ['-c', 'core.hooksPath=/dev/null', 'clone', '--', url, clonedPath], { timeout: 600_000 });
          } catch (error) {
            let cleanup = '';
            try {
              await rmdir(clonedPath);
            } catch (cleanupErrorCaught) { const cleanupError = asError(cleanupErrorCaught);
              if (cleanupError.code !== 'ENOENT') cleanup = ' Le dossier ' + clonedPath + ' a été conservé.';
            }
            throw new Error('Échec du clonage : ' + errorMessage(error) + cleanup);
          }
          repo = { id: randomUUID(), project: projectId, name: origin, path: clonedPath };
        } else {
          throw new Error('Source de projet invalide.');
        }
      }
      try {
        commit(next => {
          const existing = next.projects.find(item => item.id === projectId);
          // Objectives started from the request box follow this policy: validate the plan, or go straight to a draft PR.
          const objectiveMode = input.objectiveMode === 'draft' ? 'draft' : input.objectiveMode === 'manual' ? 'manual' : existing?.objectiveMode;
          if (existing) Object.assign(existing, { name, description, modules, ...(objectiveMode ? { objectiveMode } : {}) });
          else next.projects.push({ id: projectId, name, description, modules, sample: false, ...(objectiveMode ? { objectiveMode } : {}) });
          if (repo) next.repos.push(repo);
        });
      } catch (error) {
        if (clonedPath) throw new Error('Le dépôt a été cloné dans ' + clonedPath + ', mais le projet n’a pas pu être enregistré : ' + errorMessage(error));
        if (createdPath) throw new Error('Le dépôt a été créé dans ' + createdPath + ', mais le projet n’a pas pu être enregistré : ' + errorMessage(error));
        throw error;
      }
      if (editing && modules.some(module => !project.modules.includes(module))) tick();
      return reply(200, { id: projectId });
    },
    async repo({ input, project, projectId, id }: ActionContext) {
      if (input.source === 'new') {
        if (project.sample || !hasDev(project)) throw new Error('La création d’un dépôt requiert un projet réel avec le module Dev.');
        const parent = clean(input.path, 1000) || projectsDir();
        if (!isAbsolute(parent)) throw new Error('Indique un chemin absolu vers un dossier.');
        const created = await newRepository(parent, clean(input.name, 100) || repoSlug(project.name), project.description || '', input);
        commit(next => next.repos.push({ id: randomUUID(), project: projectId, ...created.record }));
        return;
      }
      const name = required(input.name, 'Le nom du dépôt');
      const path = required(input.path, 'Le chemin du dépôt', 1000);
      if (!path.startsWith('/')) throw new Error('Indique un chemin absolu vers un dépôt cloné.');
      const gitPath = await gitRoot(path).catch(() => { throw new Error('Aucun dépôt Git lisible à ce chemin.'); });
      if (getState().repos.some(repo => repo.project === projectId && repo.path === gitPath)) throw new Error('Ce dépôt est déjà associé.');
      const local = await withoutRemote(gitPath);
      commit(next => next.repos.push({ id: randomUUID(), project: projectId, name, path: gitPath, ...local }));
    },
    async repoGithub({ input, projectId, id }: ActionContext) {
      const repo = belongs(getState().repos, id, projectId);
      if (!repo?.path) throw new Error('Dépôt introuvable.');
      if (getState().tasks.some(task => task.project === projectId && activeTask(task) && task.repos.includes(id))) {
        throw new Error('Attends la fin des missions en cours sur ce dépôt.');
      }
      const origin = await linkGithub(repo.path, { name: clean(input.name, 100) || repoSlug(basename(repo.path)), url: clean(input.url, 500) });
      commit(next => {
        const current = belongs(next.repos, id, projectId)!;
        current.name = origin;
        delete current.local;
      });
    },
    repoRemove({ projectId, id, agent }: ActionContext) {
      if (!belongs(getState().repos, id, projectId)) throw new Error('Dépôt introuvable.');
      if (getState().tasks.some(task => task.project === projectId && activeTask(task) && task.repos.includes(id))) throw new Error('Une mission en attente ou en cours utilise ce dépôt.');
      commit(next => {
        next.repos = next.repos.filter(repo => repo.project !== projectId || repo.id !== id);
        // Never widen an agent's scope: an emptied selection stays empty.
        for (const item of next.agents.filter(item => item.project === projectId && item.repoIds)) item.repoIds = item.repoIds.filter((repoId: string) => repoId !== id);
        const autonomy = next.projects.find(item => item.id === projectId)!.autonomy;
        if (autonomy?.repos?.includes(id)) {
          autonomy.repos = autonomy.repos.filter(repoId => repoId !== id);
          if (!autonomy.repos.length && autonomy.mode !== 'manual') autonomy.paused = true;
        }
      });
    },
    async projectRemove({ input, project, projectId }: ActionContext) {
      if (isAssistant(project)) throw new Error('L’assistant personnel ne peut pas être supprimé.');
      if (clean(input.confirm) !== project.name) throw new Error('Saisis le nom exact du projet pour confirmer.');
      if (getState().inbox.some(item => item.project === projectId && item.issueDrafts?.some(draft => draft.state === 'sending')) ||
        automationPolls.has(projectId) || getState().tasks.some(task => task.project === projectId && activeTask(task)) ||
        getState().runs.some(run => run.project === projectId && ['queued', 'running'].includes(run.status))) {
        throw new Error('Attends la fin des missions en cours avant de supprimer ce projet.');
      }
      const patches = getState().tasks.filter(task => task.project === projectId).flatMap(task => [
        ...(task.patches || []), task.githubRepair?.result?.patch, task.comparison?.seed,
      ].filter(Boolean));
      commit(next => {
        next.projects = next.projects.filter(item => item.id !== projectId);
        for (const key of ['repos', 'agents', 'schedules', 'runs', 'inbox', 'tasks', 'journal', 'lessons', 'usage', 'posts']) next[key] = (next[key] || []).filter((item: { project: string }) => item.project !== projectId);
      });
      releaseRevisions(patches);
      clearMemory(projectId);
      await rm(memoryPath(projectId), { force: true });
      await rm(journalPath(projectId), { force: true });
    },
    repoTest({ input, projectId, id }: ActionContext) {
      if (!belongs(getState().repos, id, projectId)) throw new Error('Dépôt introuvable.');
      const mode = input.mode || 'container';
      if (!['local', 'container'].includes(mode)) throw new Error('Choisis un mode de test valide.');
      const image = mode === 'container' ? clean(input.image, 200) : '';
      const command = clean(input.command, 3000);
      const checks = [...new Set(clean(input.checks, 1500).split('\n').map(item => item.trim()).filter(Boolean))];
      const install = clean(input.install, 1000);
      const previous = belongs(getState().repos, id, projectId)!.test;
      // The download of an official image is allowed per repository; a missing tool is remembered while the tests stay in a container.
      const extra = mode === 'container' ? { ...(input.pull === 'on' ? { pull: true } : {}), ...(previous?.missing ? { missing: previous.missing } : {}) } : {};
      if (mode === 'container' && (Boolean(image) !== Boolean(command) || (image && !/^[a-zA-Z0-9][a-zA-Z0-9._/@:-]*$/.test(image)))) {
        throw new Error('Renseigne une image de conteneur valide et une commande, ou laisse les deux champs vides.');
      }
      commit(next => {
        const repo = belongs(next.repos, id, projectId)!;
        repo.test = { mode, image, command, checks, ...(install ? { install } : {}), ...extra };
        if (input.dependencyCheck) repo.dependencyCheck = input.dependencyCheck === 'off' ? 'off' : undefined;
      });
    },
    async diagnostics({ reply }: ActionContext) {
      return reply(200, { results: await diagnostics() });
    },
  };
}
