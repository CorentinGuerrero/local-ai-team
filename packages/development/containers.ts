import type { Patch, TestConfig } from '../core/types.js';
import { asError, errorMessage } from '../core/errors.js';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rename, rm, stat, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import { command } from '../core/process.js';
import { localGit, namePattern, revisionPattern } from './git.js';
import { detectInstall, officialImages, toolCache } from './test-detection.js';

// Folders an installation fills: kept between runs while the manifests do not change.
const installedFolders = ['node_modules', '.venv', toolCache];
const keptInstalls = 8;
// Total size of the kept installations, in megabytes: node_modules alone can weigh hundreds.
const cacheLimit = () => Math.max(0, Number(process.env.LOCAL_AI_TEAM_DEPS_CACHE_MB) || 2048);
const sizeOf = (path: string) => command('du', ['-sk', path], { timeout: 60_000 }).then(text => Number(text.split(/\s/)[0]) / 1024 || 0, () => 0);

// In a container, Maven, Gradle, Go and Cargo keep their downloads in the checkout, so they are cached with it,
// and the tests read them without network.
const toolHome = '/workspace/' + toolCache;
const toolEnvironment = 'mkdir -p ' + toolHome + ' && export MAVEN_OPTS="-Dmaven.repo.local=' + toolHome + '/m2 $MAVEN_OPTS" GRADLE_USER_HOME=' + toolHome + '/gradle ' +
  'GOMODCACHE=' + toolHome + '/gomod GOFLAGS=-mod=mod CARGO_HOME=' + toolHome + '/cargo; ';
// The downloads were checked against the Go checksum database during the installation.
const offlineEnvironment = 'export GOPROXY=off GOSUMDB=off CARGO_NET_OFFLINE=true; ';

// The tool a test command starts with: npm, mvn, go…; ./gradlew needs Java.
const toolOf = (script: string) => {
  const first = String(script).trim().split(/\s+/)[0] || '';
  return first === './gradlew' ? 'java' : first;
};

/** What to say when a tool is missing: installing it here is better than its image. */
function missingTool(tool: string) {
  // ./gradlew only needs Java: its image is Gradle's.

  const image: [string, { tool: string, label: string, size: string, brew: string }] | undefined = tool === 'java' ? ['gradle:8-jdk21', { ...officialImages['gradle:8-jdk21'], label: 'Java', brew: 'brew install openjdk' }]
    : Object.entries(officialImages).find(([, item]) => item.tool === tool);
  const local = image ? image[1].label + ' n’est pas installé sur cette machine. Mieux vaut l’installer (' + image[1].brew + ') puis choisir « Sur cette machine » dans Dépôts → Tests et CI : ' +
    'les tests sont plus rapides, sans image à télécharger, et tu peux lancer le projet toi-même.' : 'Une commande est introuvable sur cette machine. Installe l’outil du projet.';
  return image ? local + ' Sinon, autorise le téléchargement de l’image officielle ' + image[0] + ' (' + image[1].size + ') dans Tests et CI.' : local;
}

// Copy-on-write where the file system allows it, so restoring node_modules stays cheap.
async function copyTree(source: string, target: string) {
  if (process.platform === 'darwin') {
    try {
      return await command('cp', ['-cR', source, target], { timeout: 300_000 });
    } catch {
      await rm(target, { recursive: true, force: true });
    }
  }
  await command('cp', process.platform === 'linux' ? ['-R', '--reflink=auto', source, target] : ['-R', source, target], { timeout: 300_000 });
}

async function restoreInstall(cache: string, checkout: string) {
  if (!existsSync(cache)) return false;
  for (const folder of await readdir(cache)) await copyTree(join(cache, folder), join(checkout, folder));
  const now = new Date();
  await utimes(cache, now, now).catch(() => {});
  return true;
}

// Saved under a temporary name then renamed, so a run never reads a half-written copy; the oldest copies go.
async function saveInstall(cache: string, checkout: string) {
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
  // The most recent copies are kept within the count and the size; the one just saved always stays.
  let total = 0;
  for (const [index, { name }] of entries.sort((a, b) => b.time - a.time).entries()) {
    total += await sizeOf(join(root, name));
    if (index > 0 && (index >= keptInstalls || total > cacheLimit())) await rm(join(root, name), { recursive: true, force: true });
  }
}

/** The installation to run before the tests: `auto` reads it from the commit, an empty value installs nothing. */
async function installStep(patch: Pick<Patch, 'path' | 'sha'>, config: TestConfig | undefined, mode: string) {
  const setting = String(config?.install || '').trim();
  if (!setting) return { command: '', key: '' };
  if (setting === 'auto') return detectInstall(patch.path, patch.sha, { mode }).catch(() => ({ command: '', key: '' }));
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
      errors.push(engine + ' : ' + errorMessage(error));
    }
  }
  throw new Error('Aucun moteur de conteneur disponible. Vérifie que Docker ou Podman fonctionne.\n' + errors.join('\n'));
}

export async function verifyPatch(patch: Pick<import('../core/types.js').Patch, 'path' | 'sha'>, config: import('../core/types.js').TestConfig | undefined, directory: string, { containerOnly = false }: { containerOnly?: boolean } = {}): Promise<import('../core/types.js').TestResult> {
  const mode = config?.mode || 'container';
  if (containerOnly && mode === 'local') return { state: 'skipped', note: 'Le mode natif Claude Code exige des tests en conteneur.' };
  if (!config?.command || (mode === 'container' && !config.image)) return { state: 'skipped', note: 'Aucune commande de test configurée.' };
  const install = await installStep(patch, config, mode);
  const settings = { mode, command: config.command, ...(mode === 'container' ? { image: config.image } : {}), ...(install.command ? { install: install.command } : {}) };
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const work = await mkdtemp(join(directory, 'test-'));
  const name = 'local-ai-team-' + work.split('/').at(-1)!.toLowerCase();
  const checkout = join(work, 'code');
  await mkdir(checkout, { mode: 0o755 });
  let engine: string | undefined;
  let runningTests = false;
  try {
    if (mode === 'container') {
      engine = await containerEngine();
      try {
        await command(engine, ['image', 'inspect', config.image!], { timeout: 10_000 });
      } catch (error) {
        // Only an official image of the list, and only once the person allowed it, is downloaded here.
        const official = officialImages[config.image!];
        const pulled = official && config.pull
          ? await command(engine, ['pull', '--quiet', config.image!], { timeout: 1_800_000 }).then(() => true, () => false) : false;
        if (!pulled) {
          return { ...settings, state: 'failed', infrastructure: true,
            note: config.missing ? missingTool(config.missing)
              : official && !config.pull ? 'L’image ' + config.image + ' (' + official.size + ') n’est pas téléchargée. Autorise son téléchargement dans Dépôts → Tests et CI, ou charge-la avec ' + engine + ' pull ' + config.image + '.'
                : 'Image ' + config.image + ' indisponible dans ' + engine + '. Vérifie le moteur, puis charge l’image avec ' + engine + ' pull ' + config.image + '.',
            output: errorMessage(error).slice(-15000) };
        }
      }
    }
    const archive = join(work, 'source.tar');
    await localGit(patch.path, ['archive', '--format=tar', '--output=' + archive, patch.sha], { timeout: 60_000 });
    await command('tar', ['-xf', archive, '-C', checkout], { timeout: 60_000 });
    runningTests = true;
    const limits = { timeout: 600_000, maxBytes: 700_000, includeOutputOnError: true };
    // The installation is the only step with network access, in the container too; the tests never have it.
    const run = (script: string, container: string, network: boolean) => mode === 'local'
      ? command('/bin/sh', ['-c', script], { ...limits, cwd: checkout, processGroup: true })
      : command(engine!, ['run', '--rm', '--name', container, '--pull=never', ...(network ? [] : ['--network=none']),
        '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=192', '--memory=2g', '--cpus=2',
        '--mount', 'type=bind,source=' + checkout + ',target=/workspace', '--workdir=/workspace',
        // Not a login shell: /etc/profile would replace the PATH of the image, which locates go or cargo.
        '--entrypoint=/bin/sh', config.image!, '-c', script], limits);
    let prepared = '';
    if (install.command) {
      const cache = join(directory, 'dependencies', createHash('sha256').update([install.key, mode, config.image || '', install.command].join('\n')).digest('hex').slice(0, 32));
      if (await restoreInstall(cache, checkout).catch(() => false)) prepared = 'Dépendances reprises du cache : ' + install.command + '\n\n';
      else {
        try {
          await run(('tools' in install && install.tools && mode === 'container' ? toolEnvironment : '') + install.command, name + '-install', true);
        } catch (caught) {
          const error = asError(caught);
          if (mode === 'local' && error.exitCode === 127) return { ...settings, state: 'failed', infrastructure: true, note: missingTool(config.missing || ''), output: error.message.slice(-15000) };
          return { ...settings, state: 'failed', note: 'L’installation des dépendances a échoué. Vérifie les noms des paquets, ou la connexion réseau.',
            output: error.message.slice(-15000) };
        }
        await saveInstall(cache, checkout);
        prepared = 'Dépendances installées : ' + install.command + '\n\n';
      }
    }
    // An installed Python environment comes first in the PATH, so python3 and its tools are the project's.
    const script = (install.command ? 'if [ -d .venv/bin ]; then export VIRTUAL_ENV="$PWD/.venv" PATH="$PWD/.venv/bin:$PATH"; fi; ' : '') +
      ('tools' in install && install.tools && mode === 'container' ? toolEnvironment + offlineEnvironment : '') + config.command;
    const output = await run(script, name, false);
    return { ...settings, state: 'passed', output: (prepared + output).slice(-15000) };
  } catch (caught) {
    const error = asError(caught);
    // « command not found » is a tool missing on this machine, not a fault in the code: the mission does not retry it.
    if (runningTests && mode === 'local' && error.exitCode === 127) {
      return { ...settings, state: 'failed', infrastructure: true, note: missingTool(toolOf(config.command)), output: error.message.slice(-15000) };
    }
    return { ...settings, state: 'failed', ...(!runningTests ? { infrastructure: true } : {}), output: error.message.slice(-15000) };
  } finally {
    if (engine && runningTests) await command(engine, ['rm', '-f', name, name + '-install'], { timeout: 8000 }).catch(() => {});
    await rm(work, { recursive: true, force: true });
  }
}

export async function verifyMergedCriterion(origin: string, sha: string, config: TestConfig | undefined, directory: string): Promise<import('../core/types.js').TestResult> {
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
