import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rename, rm, stat, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import { command } from './process.mjs';
import { localGit, namePattern, revisionPattern } from './git.mjs';
import { detectInstall } from './test-detection.mjs';

// Folders an installation fills: kept between runs while the manifests do not change.
const installedFolders = ['node_modules', '.venv'];
const keptInstalls = 8;

// Copy-on-write where the file system allows it, so restoring node_modules stays cheap.
async function copyTree(source, target) {
  if (process.platform === 'darwin') {
    try {
      return await command('cp', ['-cR', source, target], { timeout: 300_000 });
    } catch {
      await rm(target, { recursive: true, force: true });
    }
  }
  await command('cp', process.platform === 'linux' ? ['-R', '--reflink=auto', source, target] : ['-R', source, target], { timeout: 300_000 });
}

async function restoreInstall(cache, checkout) {
  if (!existsSync(cache)) return false;
  for (const folder of await readdir(cache)) await copyTree(join(cache, folder), join(checkout, folder));
  const now = new Date();
  await utimes(cache, now, now).catch(() => {});
  return true;
}

// Saved under a temporary name then renamed, so a run never reads a half-written copy; the oldest copies go.
async function saveInstall(cache, checkout) {
  const folders = installedFolders.filter(folder => existsSync(join(checkout, folder)));
  if (!folders.length) return;
  const temporary = cache + '.tmp-' + process.pid + '-' + Date.now();
  try {
    await mkdir(temporary, { recursive: true, mode: 0o700 });
    for (const folder of folders) await copyTree(join(checkout, folder), join(temporary, folder));
    await rename(temporary, cache);
  } catch {
    await rm(temporary, { recursive: true, force: true });
    return;
  }
  const root = join(cache, '..');
  const entries = await Promise.all((await readdir(root)).filter(name => !name.includes('.tmp-'))
    .map(async name => ({ name, time: (await stat(join(root, name)).catch(() => ({ mtimeMs: 0 }))).mtimeMs })));
  for (const { name } of entries.sort((a, b) => b.time - a.time).slice(keptInstalls)) await rm(join(root, name), { recursive: true, force: true });
}

/** The installation to run before the tests: `auto` reads it from the commit, an empty value installs nothing. */
async function installStep(patch, config) {
  const setting = String(config?.install || '').trim();
  if (!setting) return { command: '', key: '' };
  if (setting === 'auto') return detectInstall(patch.path, patch.sha).catch(() => ({ command: '', key: '' }));
  return { command: setting, key: (await detectInstall(patch.path, patch.sha).catch(() => ({ key: patch.sha }))).key };
}

export async function containerEngine() {
  const selected = process.env.LOCAL_AI_TEAM_CONTAINER_ENGINE || process.env.ATELIER_CONTAINER_ENGINE;
  if (selected && !['docker', 'podman'].includes(selected)) {
    throw new Error('LOCAL_AI_TEAM_CONTAINER_ENGINE doit valoir docker ou podman.');
  }
  const errors = [];
  for (const engine of selected ? [selected] : ['docker', 'podman']) {
    try {
      await command(engine, ['version', '--format', '{{.Server.Version}}'], { timeout: 5000 });
      return engine;
    } catch (error) {
      errors.push(engine + ' : ' + error.message);
    }
  }
  throw new Error('Aucun moteur de conteneur disponible. Vérifie que Docker ou Podman fonctionne.\n' + errors.join('\n'));
}

/**
 * @param {Pick<import('./types.mjs').Patch, 'path' | 'sha'>} patch
 * @param {import('./types.mjs').TestConfig | undefined} config
 * @param {string} directory
 * @param {{ containerOnly?: boolean }} [options]
 * @returns {Promise<import('./types.mjs').TestResult>}
 */
export async function verifyPatch(patch, config, directory, { containerOnly = false } = {}) {
  const mode = config?.mode || 'container';
  if (containerOnly && mode === 'local') return { state: 'skipped', note: 'Le mode natif Claude Code exige des tests en conteneur.' };
  if (!config?.command || (mode === 'container' && !config.image)) return { state: 'skipped', note: 'Aucune commande de test configurée.' };
  const install = await installStep(patch, config);
  const settings = { mode, command: config.command, ...(mode === 'container' ? { image: config.image } : {}), ...(install.command ? { install: install.command } : {}) };
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const work = await mkdtemp(join(directory, 'test-'));
  const name = 'local-ai-team-' + work.split('/').at(-1).toLowerCase();
  const checkout = join(work, 'code');
  await mkdir(checkout, { mode: 0o755 });
  let engine;
  let runningTests = false;
  try {
    if (mode === 'container') {
      engine = await containerEngine();
      try {
        await command(engine, ['image', 'inspect', config.image], { timeout: 10_000 });
      } catch (error) {
        return { ...settings, state: 'failed', infrastructure: true,
          note: 'Image ' + config.image + ' indisponible dans ' + engine + '. Vérifie le moteur, puis charge l’image avec ' + engine + ' pull ' + config.image + '.',
          output: error.message.slice(-15000) };
      }
    }
    const archive = join(work, 'source.tar');
    await localGit(patch.path, ['archive', '--format=tar', '--output=' + archive, patch.sha], { timeout: 60_000 });
    await command('tar', ['-xf', archive, '-C', checkout], { timeout: 60_000 });
    runningTests = true;
    const limits = { timeout: 600_000, maxBytes: 700_000, includeOutputOnError: true };
    // The installation is the only step with network access, in the container too; the tests never have it.
    const run = (script, container, network) => mode === 'local'
      ? command('/bin/sh', ['-c', script], { ...limits, cwd: checkout, processGroup: true })
      : command(engine, ['run', '--rm', '--name', container, '--pull=never', ...(network ? [] : ['--network=none']),
        '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=192', '--memory=2g', '--cpus=2',
        '--mount', 'type=bind,source=' + checkout + ',target=/workspace', '--workdir=/workspace',
        '--entrypoint=/bin/sh', config.image, '-lc', script], limits);
    let prepared = '';
    if (install.command) {
      const cache = join(directory, 'dependencies', createHash('sha256').update([install.key, mode, config.image || '', install.command].join('\n')).digest('hex').slice(0, 32));
      if (await restoreInstall(cache, checkout).catch(() => false)) prepared = 'Dépendances reprises du cache : ' + install.command + '\n\n';
      else {
        try {
          await run(install.command, name + '-install', true);
        } catch (error) {
          return { ...settings, state: 'failed', note: 'L’installation des dépendances a échoué. Vérifie les noms des paquets, ou la connexion réseau.',
            output: error.message.slice(-15000) };
        }
        await saveInstall(cache, checkout);
        prepared = 'Dépendances installées : ' + install.command + '\n\n';
      }
    }
    // An installed Python environment comes first in the PATH, so python3 and its tools are the project's.
    const script = (install.command ? 'if [ -d .venv/bin ]; then export VIRTUAL_ENV="$PWD/.venv" PATH="$PWD/.venv/bin:$PATH"; fi; ' : '') + config.command;
    const output = await run(script, name, false);
    return { ...settings, state: 'passed', output: (prepared + output).slice(-15000) };
  } catch (error) {
    return { ...settings, state: 'failed', ...(!runningTests ? { infrastructure: true } : {}), output: error.message.slice(-15000) };
  } finally {
    if (engine && runningTests) await command(engine, ['rm', '-f', name, name + '-install'], { timeout: 8000 }).catch(() => {});
    await rm(work, { recursive: true, force: true });
  }
}

/** @returns {Promise<import('./types.mjs').TestResult>} */
export async function verifyMergedCriterion(origin, sha, config, directory) {
  if (!namePattern.test(origin) || !revisionPattern.test(sha)) throw new Error('Le commit fusionné est indisponible.');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const path = await mkdtemp(join(directory, 'test-'));
  try {
    await localGit(path, ['init', '--bare', '--quiet']);
    await localGit(path, ['-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential', 'fetch',
      '--quiet', '--no-tags', 'https://github.com/' + origin + '.git', sha], { timeout: 90_000 });
    return await verifyPatch({ path, sha }, config, directory);
  } finally {
    await rm(path, { recursive: true, force: true });
  }
}
