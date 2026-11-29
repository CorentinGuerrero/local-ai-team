import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { command } from './process.mjs';
import { localGit, namePattern, revisionPattern } from './git.mjs';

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
  const settings = { mode, command: config.command, ...(mode === 'container' ? { image: config.image } : {}) };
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
    const output = mode === 'local'
      ? await command('/bin/sh', ['-c', config.command], { ...limits, cwd: checkout, processGroup: true })
      : await command(engine, ['run', '--rm', '--name', name, '--pull=never', '--network=none',
        '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=192', '--memory=2g', '--cpus=2',
        '--mount', 'type=bind,source=' + checkout + ',target=/workspace', '--workdir=/workspace',
        '--entrypoint=/bin/sh', config.image, '-lc', config.command], limits);
    return { ...settings, state: 'passed', output: output.slice(-15000) };
  } catch (error) {
    return { ...settings, state: 'failed', ...(!runningTests ? { infrastructure: true } : {}), output: error.message.slice(-15000) };
  } finally {
    if (engine && runningTests) await command(engine, ['rm', '-f', name], { timeout: 8000 }).catch(() => {});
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
