import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { createVideos, storyboard } from '../../dist/packages/communication/video.js';
import { planVideo, localScenes } from '../../dist/packages/communication/video/plan.js';

test('video setup exits non-zero when an install step exceeds the timeout, and is a no-op once ready', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'setup-video-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const bin = join(dir, 'bin');
  await mkdir(bin);
  await writeFile(join(bin, 'ffmpeg'), '#!/bin/sh\necho " V....D libx264"\n', { mode: 0o755 });
  await writeFile(join(bin, 'uv'), '#!/bin/sh\nexec sleep 30\n', { mode: 0o755 });
  const script = fileURLToPath(new URL('../../scripts/setup-video.mjs', import.meta.url));
  const env = { ...process.env, PATH: bin + ':' + process.env.PATH, LOCAL_AI_TEAM_VIDEO_ENGINE: join(dir, 'engine'), LOCAL_AI_TEAM_VIDEO_SETUP_TIMEOUT: '1' };
  const started = Date.now();
  const hung = spawnSync(process.execPath, [script, '--auto'], { env, encoding: 'utf8' });
  assert.notEqual(hung.status, 0);
  assert.match(hung.stderr, /délai de 1 s dépassé/);
  assert.ok(Date.now() - started < 20000);
  await mkdir(join(dir, 'engine', 'venv', 'bin'), { recursive: true });
  await writeFile(join(dir, 'engine', 'venv', 'bin', 'python'), '');
  await writeFile(join(dir, 'engine', 'ready'), '1');
  assert.equal(spawnSync(process.execPath, [script, '--auto'], { env, encoding: 'utf8' }).status, 0);
});

test('video setup exits non-zero when ffmpeg itself hangs', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'setup-video-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const bin = join(dir, 'bin');
  await mkdir(bin);
  await writeFile(join(bin, 'ffmpeg'), '#!/bin/sh\nexec sleep 30\n', { mode: 0o755 });
  const script = fileURLToPath(new URL('../../scripts/setup-video.mjs', import.meta.url));
  const env = { ...process.env, PATH: bin + ':' + process.env.PATH, LOCAL_AI_TEAM_VIDEO_ENGINE: join(dir, 'engine'), LOCAL_AI_TEAM_VIDEO_SETUP_TIMEOUT: '1' };
  const started = Date.now();
  const hung = spawnSync(process.execPath, [script, '--auto'], { env, encoding: 'utf8' });
  assert.notEqual(hung.status, 0);
  assert.match(hung.stderr, /délai de 1 s dépassé/);
  assert.ok(Date.now() - started < 20000);
});

test('video setup rejects a cached FIFO before reading it', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'setup-video-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const bin = join(dir, 'bin');
  const assets = join(dir, 'engine', 'assets');
  await mkdir(bin);
  await mkdir(assets, { recursive: true });
  await writeFile(join(bin, 'ffmpeg'), '#!/bin/sh\necho " V....D libx264"\n', { mode: 0o755 });
  await writeFile(join(bin, 'uv'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  assert.equal(spawnSync('mkfifo', [join(assets, 'manrope.ttf')]).status, 0);
  const script = fileURLToPath(new URL('../../scripts/setup-video.mjs', import.meta.url));
  const env = { ...process.env, PATH: bin + ':' + process.env.PATH, LOCAL_AI_TEAM_VIDEO_ENGINE: join(dir, 'engine'), LOCAL_AI_TEAM_VIDEO_SETUP_TIMEOUT: '10' };
  const started = Date.now();
  const hung = spawnSync(process.execPath, [script, '--auto'], { env, encoding: 'utf8', timeout: 20000 });
  assert.equal(hung.status, 1);
  assert.match(hung.stderr, /Fichier vidéo non ordinaire : manrope\.ttf/);
  assert.ok(Date.now() - started < 20000);
});

test('start script kills a blocked installer and does not start the server', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'setup-video-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const start = fileURLToPath(new URL('../../scripts/start.sh', import.meta.url));
  const marker = join(dir, 'server-started');
  await writeFile(join(dir, 'hang.mjs'), 'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30000);\n');
  await writeFile(join(dir, 'ok.mjs'), '');
  await writeFile(join(dir, 'server.mjs'), `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(marker)}, '1');\n`);
  const env = { ...process.env, LOCAL_AI_TEAM_VIDEO_SETUP_TIMEOUT: '1', LOCAL_AI_TEAM_VIDEO_SETUP_GRACE: '1',
    LOCAL_AI_TEAM_SERVER_SCRIPT: join(dir, 'server.mjs') };
  const started = Date.now();
  const hung = spawnSync('sh', [start], { env: { ...env, LOCAL_AI_TEAM_VIDEO_SETUP_SCRIPT: join(dir, 'hang.mjs') }, encoding: 'utf8', timeout: 20000 });
  assert.notEqual(hung.status, 0);
  assert.ok(Date.now() - started < 15000);
  assert.match(hung.stderr, /le serveur n'est pas lancé/);
  assert.equal(spawnSync('test', ['-e', marker]).status, 1);
  const ok = spawnSync('sh', [start], { env: { ...env, LOCAL_AI_TEAM_VIDEO_SETUP_SCRIPT: join(dir, 'ok.mjs') }, encoding: 'utf8', timeout: 20000 });
  assert.equal(ok.status, 0);
  assert.equal(spawnSync('test', ['-e', marker]).status, 0);
  // Un délai avec zéro initial (« 0900 », « 08 ») reste décimal et n'empêche pas le démarrage.
  await rm(marker, { force: true });
  const padded = spawnSync('sh', [start], { env: { ...env, LOCAL_AI_TEAM_VIDEO_SETUP_TIMEOUT: '0900',
    LOCAL_AI_TEAM_VIDEO_SETUP_GRACE: '08', LOCAL_AI_TEAM_VIDEO_SETUP_SCRIPT: join(dir, 'ok.mjs') }, encoding: 'utf8', timeout: 20000 });
  assert.equal(padded.status, 0, padded.stderr);
  assert.equal(spawnSync('test', ['-e', marker]).status, 0);
});

test('fallback supervisor kills the whole process group of a blocked installer', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'setup-video-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const start = fileURLToPath(new URL('../../scripts/start.sh', import.meta.url));
  const pidFile = join(dir, 'child.pid');
  const marker = join(dir, 'server-started');
  await writeFile(join(dir, 'hang.mjs'), `import { spawn } from 'node:child_process'; import { writeFileSync } from 'node:fs';
const c = spawn('sleep', ['30'], { stdio: 'ignore' }); writeFileSync(${JSON.stringify(pidFile)}, String(c.pid));
setTimeout(() => {}, 30000);\n`);
  await writeFile(join(dir, 'server.mjs'), `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(marker)}, '1');\n`);
  const env = { ...process.env, LOCAL_AI_TEAM_START_NO_TIMEOUT: '1', LOCAL_AI_TEAM_VIDEO_SETUP_TIMEOUT: '1',
    LOCAL_AI_TEAM_VIDEO_SETUP_GRACE: '1', LOCAL_AI_TEAM_VIDEO_SETUP_SCRIPT: join(dir, 'hang.mjs'),
    LOCAL_AI_TEAM_SERVER_SCRIPT: join(dir, 'server.mjs') };
  const res = spawnSync('sh', [start], { env, encoding: 'utf8', timeout: 20000 });
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /le serveur n'est pas lancé/);
  assert.equal(spawnSync('test', ['-e', marker]).status, 1);
  const pid = Number(await (await import('node:fs/promises')).readFile(pidFile, 'utf8'));
  let alive = true; // sans /proc (macOS), seul process.kill(pid, 0) fait foi
  for (let i = 0; i < 20 && alive; i++) {
    try {
      process.kill(pid, 0);
      // Un processus zombie (non collecté par le PID 1) a cessé de s'exécuter.
      const stat = await (await import('node:fs/promises')).readFile(`/proc/${pid}/stat`, 'utf8').catch(() => '');
      if (stat && stat.slice(stat.lastIndexOf(')') + 2, stat.lastIndexOf(')') + 3) === 'Z') alive = false;
      else await delay(100);
    } catch { alive = false; }
  }
  assert.equal(alive, false);
});

const project = { id: 'p', modules: ['communication'], name: 'Équipe', brand: { mode: 'manual' } };
const text = 'Page blanche ?\nJe teste une voix.\nNous avons 6 voix.\nOn essaie ?';
const agent = { id: 'a', project: 'p', capabilities: ['posts'], model: 'initial' };
const state = { projects: [project], agents: [agent], posts: [] };

test('video without a writer works offline and uses only the latest carousel of this project', async () => {
  const post = { project: 'p', id: 'b', status: 'review', text: 'Ancien', final: text, deckText: text,
    deck: { slides: [{ title: 'Une sélection', value: '6', text: 'Voix à écouter.' }] } };
  const args = { input: { id: 'b' }, project, state: { ...state, posts: [post] }, prompt: assert.fail };
  assert.deepEqual(await planVideo(args), { mode: 'local', scenes: [{ title: 'Une sélection', text: '6. Voix à écouter.' }] });
  post.deckText = 'Ancien';
  const { scenes } = await planVideo(args);
  assert.deepEqual(scenes, localScenes(text));
  assert.deepEqual(storyboard(scenes).map(s => s.kind), ['page', 'voice', 'number', 'chat']);
  assert.equal(storyboard([{ ...scenes[0], style: 'robot' }])[0].kind, 'robot');
  post.project = 'other';
  await assert.rejects(planVideo(args), /introuvable/);
  const rows = localScenes(Array.from({ length: 19 }, (_, i) => 'Idée ' + i).join('\n'));
  assert.equal(rows.length, 8);
  assert.equal(rows.at(-1).text, 'Idée 18');
  assert.throws(() => storyboard([]), /scènes/);
  assert.throws(() => storyboard([{ title: 'Test', text: 'a'.repeat(181) }]), /Scène/);
  assert.throws(() => storyboard([{ ...scenes[0], style: '../file' }]), /Animation/);
});

test('each engine gets a short structured request and an optional one-off model', async () => {
  for (const cli of ['claude', 'codex', 'copilot', 'ollama']) {
    const writer = { ...agent, cli };
    let called = 0;
    const plan = await planVideo({ input: { text, agent: 'a', model: 'petit' }, project, state: { ...state, agents: [writer] },
      prompt: async (chosen, prompt, { schema }) => {
        called++;
        assert.equal(chosen.cli, cli);
        assert.equal(chosen.model, 'petit');
        assert.ok(prompt.length < 2000);
        assert.deepEqual(schema.properties.scenes.items.required, ['title', 'text']);
        return 'Voici le plan ' + JSON.stringify({ scenes: localScenes(text) });
      } });
    assert.equal(plan.mode, 'agent');
    assert.equal(called, 1);
    assert.equal(writer.model, 'initial');
  }
});

test('partial scripts are repaired and invalid numbers, links and repeated lines excluded', async () => {
  const args = { input: { text, agent: 'a' }, project, state };
  const plan = await planVideo({ ...args, prompt: async () => JSON.stringify({ scenes: [
    { text: 'Que choisir ?' }, { text: 'Que choisir ?' }, { title: '6 %', text: 'En croissance.' },
    { text: 'Voir https://example.net' }, { text: 'Il y a 9 voix.' },
  ] }) });
  assert.equal(plan.mode, 'completed');
  assert.deepEqual(plan.scenes[0], { title: 'Que choisir ?', text: 'Que choisir ?' });
  assert.deepEqual(plan.scenes.slice(1), localScenes(text));
  for (const prompt of [async () => 'mal formé', async () => { throw Error('offline'); }]) {
    assert.deepEqual(await planVideo({ ...args, prompt }), { mode: 'fallback', scenes: localScenes(text) });
  }
  await assert.rejects(planVideo({ ...args, state: { agents: [{ ...agent, capabilities: [] }] }, prompt: assert.fail }), /indisponible/);
});

test('video jobs are serialized, cancellable, and serve only finished exports from their owner', async t => {
  const data = await mkdtemp(join(tmpdir(), 'lat-video-'));
  const previous = process.env.LOCAL_AI_TEAM_VIDEO_ENGINE;
  const engine = process.env.LOCAL_AI_TEAM_VIDEO_ENGINE = join(data, 'engine');
  t.after(async () => {
    if (previous === undefined) delete process.env.LOCAL_AI_TEAM_VIDEO_ENGINE;
    else process.env.LOCAL_AI_TEAM_VIDEO_ENGINE = previous;
    await rm(data, { force: true, recursive: true });
  });
  const owner = { ...project }, other = { ...project, id: 'o' };
  const current = { projects: [owner, other] };
  const api = createVideos({ data, getState: () => current, commit: f => f(current), announceChange() {},
    render: async ({ cwd, payload, signal, onProgress }) => {
      onProgress(50);
      if (payload.voice === 'none') return once(signal, 'abort');
      await writeFile(join(cwd, 'movie.mp4'), 'movie');
      await writeFile(join(cwd, 'captions.srt'), 'captions');
    } });
  const start = (voice, project = owner) => api.actions.videoRender({ project, input: { voice, scenes: localScenes(text) }, reply: (_, v) => v.id });
  // Outside Docker nothing installs the engine: the message gives the documented command instead of asking to wait.
  const previousAuto = process.env.LOCAL_AI_TEAM_VIDEO_AUTOINSTALL;
  t.after(() => {
    if (previousAuto === undefined) delete process.env.LOCAL_AI_TEAM_VIDEO_AUTOINSTALL;
    else process.env.LOCAL_AI_TEAM_VIDEO_AUTOINSTALL = previousAuto;
  });
  delete process.env.LOCAL_AI_TEAM_VIDEO_AUTOINSTALL;
  assert.throws(() => start('paul'), /npm run video:setup/);
  assert.equal(api.summary().autoInstall, false);
  process.env.LOCAL_AI_TEAM_VIDEO_AUTOINSTALL = '1';
  assert.throws(() => start('paul'), /finit de s’installer/);
  assert.equal(api.summary().autoInstall, true);
  await mkdir(join(engine, 'venv/bin'), { recursive: true });
  await writeFile(join(engine, 'venv/bin/python'), '');
  await writeFile(join(engine, 'ready'), '');
  assert.throws(() => start('paul', { modules: [] }), /Communication/);
  assert.throws(() => start(['paul']), /Voix/);
  assert.throws(() => start('../file'), /Voix/);
  const wait = async fn => {
    for (let i = 0; i < 100 && !fn(); i++) await delay(10);
    assert.ok(fn());
  };
  const first = start('none');
  assert.throws(() => start('estelle'), /en cours/);
  await wait(() => api.summary().progress[first] === 50);
  assert.throws(() => api.actions.videoCancel({ project: other, input: { id: first } }), /introuvable/);
  api.actions.videoCancel({ project: owner, input: { id: first } });
  await wait(() => owner.videos[0].status === 'failed');
  assert.match(owner.videos[0].error, /annulé/);
  const id = start('paul');
  await wait(() => owner.videos[0].status === 'ready');
  async function get(project, format, range = undefined) {
    const res = new PassThrough();
    let status, body = '';
    res.setHeader = () => {};
    res.writeHead = code => { status = code; };
    res.on('data', chunk => { body += chunk; });
    const end = once(res, 'end');
    await api.serve({ url: '/api/video?' + new URLSearchParams({ project, format, id }), headers: { range } }, res,
      code => { status = code; res.end(); });
    await end;
    return { status, body };
  }
  assert.deepEqual(await get('p', 'mp4', 'bytes=1-3'), { status: 206, body: 'ovi' });
  assert.equal((await get('p', 'mp4', 'bytes=99-')).status, 416);
  assert.equal((await get('p', 'srt')).body, 'captions');
  assert.equal((await get('o', 'mp4')).status, 404);
  assert.equal((await get('p', '../ready')).status, 404);
  api.actions.videoRemove({ project: owner, input: { id } });
  assert.equal((await get('p', 'mp4')).status, 404);
});

test('the same script changes with the project and never adds mascots outside the agents theme', async () => {
  const { chooseVideoTheme, videoThemes } = await import('../../dist/packages/communication/video/style.js');
  const scenes = localScenes('Tout commence ici.\nUn pas de plus.\nEt maintenant ?');
  const examples = [
    [{ name: 'com', brand: { site: 'https://someone.github.io/local-ai-team/' } }, 'agents', 'robot'],
    [{ name: 'Entity Flow' }, 'trace', 'flow'],
    [{ description: 'Un club de tennis' }, 'sport', 'timer'],
    [{ context: { about: 'Plateforme de données' } }, 'data', 'network'],
    [{ brand: { siteTopic: 'nature' } }, 'nature', 'sprout'],
    [{ name: 'Sans contexte' }, 'abstract', 'orbit'],
  ];
  for (const [source, theme, kind] of examples) {
    assert.equal(chooseVideoTheme(source), theme);
    assert.equal(storyboard(scenes, theme)[0].kind, kind);
  }
  for (const key of Object.keys(videoThemes).filter(k => !['auto', 'agents'].includes(k))) {
    const auto = storyboard(localScenes('Nos agents travaillent en équipe.\nLa suite ?\nLa page blanche.\nUne nouvelle idée.'), key);
    assert.ok(auto.every(s => !['team', 'robot'].includes(s.kind)));
  }
  assert.equal(chooseVideoTheme({ name: 'Local AI Team' }, 'Nos pull requests sur GitHub.'), 'agents');
  assert.equal(chooseVideoTheme({ name: 'Local AI Team' }, '', 'Sans les petits robots'), 'abstract');
  assert.equal(chooseVideoTheme({ name: 'Local AI Team' }, '', 'Suis le trajet du colis, sans robots'), 'trace');
  assert.equal(chooseVideoTheme({ name: 'Projet' }, 'Les agents de notre équipe'), 'abstract');
  assert.equal(chooseVideoTheme({}, 'Un marathon'), 'sport');
  assert.equal(chooseVideoTheme({}, '', 'Avec des robots'), 'agents');
  assert.equal(chooseVideoTheme({}, '', '', 'auto', 'agents'), 'abstract');
  assert.equal(chooseVideoTheme({}, '', '', 'auto', 'nature'), 'nature');
  assert.equal(chooseVideoTheme({ brand: { videoTheme: 'data' } }, 'Un marathon'), 'data');
  assert.equal(chooseVideoTheme({ brand: { videoTheme: 'data' } }, '', 'Tennis', 'shop'), 'shop');
  assert.throws(() => chooseVideoTheme({}, '', '', 'toString'), /inconnu/);
  assert.equal(storyboard([{ title: 'Une offre', text: 'Nouvelle offre', style: 'bag' }], 'sport')[0].kind, 'bag');
});

test('website branding retains only a known visual topic and projects can pin or reset their preference', async () => {
  const { importBrand } = await import('../../dist/packages/communication/sources.js');
  const { brandFrom } = await import('../../dist/packages/communication/brand.js');
  const clean = value => String(value || '').trim();
  const site = 'https://example.org/';
  const detected = await importBrand(site, async () => ({ url: new URL(site),
    body: '<style>body{background:#ffbbcc}</style><script>colis</script><h1>Notre tournoi de padel</h1>' }));
  assert.equal(detected.siteTopic, 'sport');
  assert.ok(!JSON.stringify(detected).includes('tournoi'));
  const saved = brandFrom({ mode: 'auto', site, siteTopic: detected.siteTopic, videoTheme: 'trace' }, {}, clean);
  assert.equal(saved.videoTheme, 'trace');
  assert.equal(saved.siteTopic, 'sport');
  const reset = brandFrom({ mode: 'auto', site: 'https://example.net/', videoTheme: 'auto' }, saved, clean);
  assert.equal(reset.videoTheme, undefined);
  assert.equal(reset.siteTopic, undefined);
  assert.throws(() => brandFrom({ mode: 'auto', videoTheme: '../x' }, {}, clean), /inconnu/);
});

test('creative mode accepts an idea or a blank prompt and chooses a permitted project writer', async () => {
  const local = { ...project, description: 'Un outil qui suit le parcours des colis.' };
  const writer = { ...agent, id: 'writer', role: 'Communication' };
  const context = { ...state, agents: [agent, { ...writer, id: 'other', project: 'o' }, writer],
    posts: [{ status: 'published', project: 'o', text: 'Publication hors projet' }] };
  for (const instruction of ['', 'Raconte une enquête autour d’un colis.']) {
    const plan = await planVideo({ input: { sourceMode: 'creative', instruction }, project: local, state: context,
      prompt: async (chosen, brief, { schema }) => {
        assert.equal(chosen.id, 'writer');
        assert.ok(brief.includes('Un outil qui suit le parcours des colis.'));
        assert.ok(brief.includes(instruction));
        assert.ok(!brief.includes('Publication hors projet'));
        assert.ok(schema.properties.scenes.items.properties.style.enum.includes('parcel'));
        return JSON.stringify({ theme: 'trace', scenes: [
          { title: 'Une piste', text: 'Imagine un colis dont tu cherches le parcours.', style: 'parcel' },
          { title: 'Le trajet', text: 'Tu rassembles les événements pour retrouver son trajet.', style: 'route' },
          { title: 'À toi de jouer', text: 'Quelle piste suivrais-tu en premier ?', style: '../file' },
        ] });
      } });
    assert.equal(plan.mode, 'creative');
    assert.equal(plan.suggestion, 'trace');
    assert.deepEqual(plan.scenes.map(s => s.style), ['parcel', 'route', undefined]);
  }
  await assert.rejects(planVideo({ input: { sourceMode: 'creative' }, project: local, state: context,
    prompt: async () => '{}' }), /scénario exploitable/);
  await assert.rejects(planVideo({ input: { sourceMode: 'creative' }, project: local, state: { ...context, agents: [] } }),
    /Ajoute un agent/);
});

test('advanced motion uses the selected writer, survives editing and falls back per scene', async () => {
  const { directMotion, motionMode } = await import('../../dist/packages/communication/video/motion.js');
  const { videoWriter } = await import('../../dist/packages/communication/video/plan.js');
  const writer = videoWriter({ model: 'advanced-model' }, project, { agents: [
    { ...agent, project: 'another' }, { ...agent, capabilities: [] }, agent,
  ] });
  assert.equal(writer.model, 'advanced-model');
  assert.equal(agent.model, 'initial');
  const scenes = localScenes(text);
  const input = { agent: writer, project, scenes, theme: 'trace', mode: 'advanced', instruction: 'Suis le colis.' };
  const directed = await directMotion({ ...input, prompt: async (chosen, message, {schema}) => {
    assert.equal(chosen, writer);
    assert.match(message, /Suis le colis/);
    assert.equal(schema.properties.scenes.maxItems, scenes.length);
    return JSON.stringify({ scenes: [
      { layout: 'full', transition: 'slide', layers: [
        { type: 'parcel', x: 20, toX: 80, start: 5, end: 23, rotation: 900, script: 'ignored' },
        { type: 'bubble', label: 'Livré', start: 60, end: 80 },
        { type: 'robot' }, { type: 'text', label: '987 colis' },
      ] },
      { layers: [{ type: 'script' }] },
    ] });
  } });
  const result = storyboard(directed, 'trace', 'advanced');
  const { layers, transition, layout } = result[0].motion;
  assert.equal(transition, 'slide');
  assert.equal(layout, 'full');
  assert.equal(layers.length, 2);
  assert.equal(layers[0].rotation, 360);
  assert.equal(layers[0].toX, 80);
  assert.equal(layers[0].script, undefined);
  assert.equal(layers[0].start, 0);
  assert.ok(layers[0].end >= layers[1].start);
  assert.equal(layers[1].end, 100);
  assert.deepEqual(result.slice(1), storyboard(scenes, 'trace').slice(1));
  assert.deepEqual(storyboard(directed, 'trace'), storyboard(scenes, 'trace'));
  assert.deepEqual(await directMotion({ ...input, prompt: async () => 'oops' }), scenes);
  assert.deepEqual(await directMotion({ ...input, agent: undefined }), scenes);
  assert.throws(() => motionMode('unsafe'), /inconnu/);
});

test('creative motion delegates layout and timing, malformed positions are repaired', async () => {
  const { validateMotion } = await import('../../dist/packages/communication/video/motion.js');
  const scene = localScenes(text)[0];
  const layers = Array(14).fill({ type: 'page', x: 1080, y: 600, rotation: -42 });
  const creative = validateMotion({ layers, layout: 'full' }, scene, 'editorial', 'creative');
  assert.equal(creative.layers.length, 4);
  assert.equal(creative.layout, 'title');
  assert.equal(creative.layers[0].x, undefined);
  const advanced = validateMotion({ layers }, scene, 'editorial', 'advanced');
  assert.equal(advanced.layers.length, 4);
  assert.equal(validateMotion({ layers: Array(12).fill({ type: 'ring', x: 45, y: 50 }) }, scene, 'editorial', 'advanced').layers.length, 10);
  assert.equal(advanced.layers[0].x, 25);
  assert.equal(advanced.layers[1].x, 75);
  assert.equal(advanced.layers[0].end, 100);
});
