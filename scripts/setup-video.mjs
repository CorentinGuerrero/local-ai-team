// Optional local worker. Only the installer contacts package and model registries.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const data = resolve(process.env.LOCAL_AI_TEAM_DATA_DIR || process.env.ATELIER_DATA_DIR || join(root, '.data'));
const engine = resolve(process.env.LOCAL_AI_TEAM_VIDEO_ENGINE || join(data, 'video-engine'));
const assets = join(engine, 'assets');
const python = join(engine, 'venv', 'bin', 'python');
// Délai maximal global (secondes) : au-delà, une commande est tuée et le script sort avec un code non nul.
const limit = Number(process.env.LOCAL_AI_TEAM_VIDEO_SETUP_TIMEOUT) > 0 ? Number(process.env.LOCAL_AI_TEAM_VIDEO_SETUP_TIMEOUT) : 1500;
const deadline = Date.now() + limit * 1000;
// Échéance externe : couvre aussi les opérations de fichiers (lecture bloquée sur le volume).
setTimeout(() => {
  console.error('Installation vidéo : délai de ' + limit + ' s dépassé.');
  process.exit(1);
}, limit * 1000).unref();
const run = (file, args, /** @type {import('node:child_process').ExecFileSyncOptions} */ options = { stdio: 'inherit' }) => {
  const left = deadline - Date.now();
  if (left <= 0) throw new Error('Installation vidéo : délai de ' + limit + ' s dépassé.');
  try {
    return execFileSync(file, args, { ...options, timeout: left, killSignal: 'SIGKILL',
      env: { ...process.env, UV_PYTHON_INSTALL_DIR: join(engine, 'python') } });
  } catch (error) {
    if (error.code === 'ETIMEDOUT') throw new Error('Installation vidéo : délai de ' + limit + ' s dépassé (' + file + ').');
    throw error;
  }
};
const hash = async path => createHash('sha256').update(await readFile(path)).digest('hex');
const base = 'https://huggingface.co/kyutai/pocket-tts-without-voice-cloning/resolve/0fc18535ef60b43603130f82832a2b6dbbe6b04b/languages/french/';
const checksums = {
  'manrope.ttf': '3ae11c49db0455a3cc33e37d380f20fdb8c7f8b41dc07625c177e3d87a9d6ae6',
  'model.safetensors': '56366cfed6c25bfcd3bf4c61e66e06efaf52e78a5d06e1dcade1c588495bc699',
  'tokenizer.json': '6211acffe9cb95172f71f0051f18e26ea305b2b32ea00b331ee976551c70887f',
  'estelle.safetensors': 'd9efd55657f74ba9483caec23f9fd1d155e121b058feef86af3760d54ea8aa15',
  'lola.safetensors': '751ff3e4cf0a917cf520e8ece16960d588b350b2dcb7463ce5c2ea1d4ee1666a',
  'paul.safetensors': '85d2f623d5de93dbc33b56f7cbdb90bfaf100c1a7a0958848326223bc7cda5ed',
  'caro_davy.safetensors': '40db2cb5e47bb98f151d7a3591ae269fd437682c08e4762a231009ac516bb66d',
  'charles.safetensors': '956942f32745023f512ca99a45514648c8bbf4a4edc5bb5fdcb7c1a5dd5fbf97',
  'marius.safetensors': 'f2b741148f2bc01f617e0aedfc5767f477b150b36f98490fa49f8ed0a39556fd',
};
// --auto : appelé au démarrage du service, ne fait rien si le moteur est déjà installé.
if (process.argv.includes('--auto') && existsSync(join(engine, 'ready')) && existsSync(python)) process.exit(0);
await mkdir(assets, { recursive: true, mode: 0o700 });
const encoders = String(run('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8' }));
if (!/\blibx264\b/.test(encoders)) throw new Error('Installe FFmpeg avec libx264.');
run('uv', ['venv', '--allow-existing', '--python', '3.12', join(engine, 'venv')]);
run('uv', ['pip', 'install', '--python', python, 'pocket-tts==4.0.1', 'pillow==12.2.0', 'numpy', 'scipy', 'pyyaml']);
for (const [name, digest] of Object.entries(checksums)) {
  const path = join(assets, name);
  const existing = await lstat(path).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (existing && !existing.isFile()) throw new Error('Fichier vidéo non ordinaire : ' + name);
  if (existing && await hash(path) === digest) continue;
  const url = name === 'manrope.ttf' ? 'https://raw.githubusercontent.com/google/fonts/main/ofl/manrope/Manrope%5Bwght%5D.ttf'
    : base + (['model.safetensors', 'tokenizer.json'].includes(name) ? '' : 'embeddings/') + name;
  const temp = path + '.part';
  try {
    run('curl', ['-fL', '--retry', '3', '--connect-timeout', '30', '--speed-limit', '1024', '--speed-time', '60', '--proto', '=https', '-o', temp, url]);
    if (await hash(temp) !== digest) throw new Error('Empreinte incorrecte pour ' + name);
    await rename(temp, path);
  } finally { await rm(temp, { force: true }); }
}
run(python, ['-IB', join(root, 'packages/communication/video/speech.py'), assets]);
await writeFile(join(engine, 'ready'), '1');
console.log('Vidéo installée. Recharge la page Communication.');
