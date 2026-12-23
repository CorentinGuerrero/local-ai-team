import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ActionContext, ActionInput, Brand, Project, Scene, Services, Video } from '../core/types.js';
import { errorMessage } from '../core/errors.js';
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { keepAwake } from '../core/process.js';
import { withUsage } from '../core/usage.js';
import { moduleEnabled } from '../core/project-modules.js';
import { chooseVideoTheme, videoSceneChoice, videoThemes, videoAnimations } from './video/style.js';
import { ensureBrand } from './brand.js';
import { vectorShapes } from '../visuals/vector.js';
import { surfaces } from '../visuals/deck.js';
import { directMotion, motionMode, validateMotion } from './video/motion.js';
import { planVideo, validateScenes, videoWriter } from './video/plan.js';

type Reply = (code: number, body: unknown) => void;

const worker = fileURLToPath(new URL('./video/render.py', import.meta.url));
const voices = JSON.parse(readFileSync(new URL('./video/voices.json', import.meta.url), 'utf8'));
const idPattern = /^[a-f0-9-]{36}$/;
const formats = { mp4: ['movie.mp4', 'video/mp4'], srt: ['captions.srt', 'application/x-subrip'] };

export function storyboard(scenes: Scene[], theme = 'abstract', mode = 'auto') {
  let previous: string | undefined;
  return validateScenes(scenes).map(({ title, text }, index) => {
    const animation = videoSceneChoice(theme, { title, text, style: scenes[index].style }, index, previous);
    previous = animation.kind;
    const motion = validateMotion(scenes[index].motion, { title, text }, theme, mode);
    return { title, text, ...animation, ...(motion ? { motion } : {}) };
  });
}

// Raw SVG never reaches a browser parser or the Python worker.
export function drawingPayload(scenes: Scene[]) {
  return scenes.map(scene => !scene.motion ? scene : { ...scene, motion: { ...scene.motion,
    layers: scene.motion.layers.map(({ svg, ...layer }) => layer.type === 'svg'
      ? { ...layer, geometry: vectorShapes(svg!) } : layer) } });
}

function inspectFrames(python: string, assets: string, brand: Brand | undefined, scenes: Scene[]) {
  return new Promise<(string | null)[]>((resolve, reject) => {
    const script = fileURLToPath(new URL('./video/review.py', import.meta.url));
    const child = execFile(python, ['-IB', script, assets], { timeout: 20000, maxBuffer: 16384, env: { PATH: process.env.PATH } },
      (error, output) => {
        if (error) return reject(error);
        try { resolve(JSON.parse(output)); } catch (e) { reject(e); }
      });
    child.stdin!.on('error', reject);
    child.stdin!.end(JSON.stringify({ palette: surfaces(brand), scenes: drawingPayload(scenes) }));
  });
}

function execute({ python, assets, cwd, payload, onProgress, signal }: { python: string; assets: string; cwd: string; payload: object; onProgress: (progress: number) => void; signal: AbortSignal }) {
  return new Promise((done, reject) => {
    const child = spawn(python, ['-IB', worker, assets], {
      cwd, detached: true, stdio: ['pipe', 'pipe', 'pipe'],
      env: { PATH: process.env.PATH, HOME: cwd, HF_HUB_OFFLINE: '1', TOKENIZERS_PARALLELISM: 'false' },
    });
    let failure: string | undefined, error = '', buffer = '';
    function stop() {
      if (!child.pid) return;
      try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
    }
    const timer = setTimeout(() => { failure = 'Rendu trop long. Raccourcis le scénario.'; stop(); }, 900_000);
    signal.addEventListener('abort', stop, { once: true });
    child.stderr.on('data', chunk => { error = (error + chunk).slice(-2000); });
    child.stdout.on('data', chunk => {
      const lines = (buffer + chunk).split('\n');
      buffer = lines.pop()!;
      for (const line of lines) if (/^\d{1,2}$/.test(line)) onProgress(Number(line));
    });
    child.on('error', () => { failure = 'Moteur indisponible. Redémarre le service pour relancer l’installation.'; });
    child.on('close', code => {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      if (code === 0 && !signal.aborted) return done(undefined);
      reject(new Error(failure || (error.includes('Duration limit') ? 'Vidéo trop longue. Raccourcis les scènes.'
        : 'Échec du rendu. Vérifie FFmpeg et les journaux du service.')));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(payload));
  });
}

export function createVideos({ data, getState, commit, announceChange, modelName, now, render = execute }: Pick<Services, 'getState' | 'commit' | 'modelName' | 'now'> & { data: string; announceChange: () => void; render?: typeof execute }) {
  const engine = resolve(process.env.LOCAL_AI_TEAM_VIDEO_ENGINE || join(data, 'video-engine'));
  const assets = join(engine, 'assets'), python = join(engine, 'venv/bin/python');
  const folder = (id: string) => join(data, 'videos', id);
  const ready = () => existsSync(join(engine, 'ready')) && existsSync(python);
  // Set by the Docker image, whose start installs the engine before the service listens.
  const auto = () => process.env.LOCAL_AI_TEAM_VIDEO_AUTOINSTALL === '1';
  const jobs = new Map<string, { controller: AbortController; progress: number }>();
  const only = (project: Project) => {
    if (!moduleEnabled(project, 'communication')) throw new Error('Active le module Communication.');
    if (!ready()) throw new Error(auto() ? 'Le moteur vidéo finit de s’installer. Réessaie dans quelques minutes.'
      : 'Le moteur vidéo n’est pas installé. Lance « npm run video:setup » sur la machine du service, puis recharge la page.');
  };
  function update(project: string, id: string, fields: Partial<Video>) {
    commit(next => {
      const video = next.projects.find(p => p.id === project)?.videos?.find(v => v.id === id);
      if (video) Object.assign(video, fields);
    });
  }
  async function run(project: Project, video: Video, controller: AbortController) {
    const { id } = video;
    const cwd = folder(id);
    try {
      await mkdir(cwd, { mode: 0o700, recursive: true });
      const { background, accent, logo } = project.brand || {};
      const payload = { project: project.name, theme: video.theme, scenes: drawingPayload(video.scenes), voice: video.voice, music: video.music,
        palette: surfaces({ background, accent }), logo: logo?.split(',')[1] };
      if (!controller.signal.aborted) await render({ python, assets, cwd, payload, signal: controller.signal,
        onProgress: progress => {
          if (!controller.signal.aborted) { jobs.get(id)!.progress = progress; announceChange(); }
        } });
      if (controller.signal.aborted) throw new Error('Rendu annulé.');
      for (const [file] of Object.values(formats)) {
        if (!(await stat(join(cwd, file))).size) throw new Error('Export vide.');
      }
      update(project.id, id, { status: 'ready' });
    } catch (error) {
      await rm(cwd, { recursive: true, force: true }).catch(() => {});
      update(project.id, id, { status: 'failed', error: controller.signal.aborted ? 'Rendu annulé.' : errorMessage(error) });
    } finally { jobs.delete(id); announceChange(); }
  }

  const actions = {
    async videoPlan({ input, project, reply }: { input: ActionInput; project: Project; reply: ActionContext['reply'] }) {
      only(project);
      const mode = motionMode(input.motionMode);
      const model = input.agent || input.sourceMode === 'creative' || mode !== 'auto' ? modelName(input.model) : '';
      const request = { ...input, model };
      const result = await withUsage({ getState, commit, project: project.id, id: randomUUID(), now }, async () => {
        const plan = await planVideo({ input: request, project, state: getState(), commit });
        let current = getState().projects.find(p => p.id === project.id) || project;
        const post = input.id && getState().posts.find(p => p.project === project.id && p.id === input.id);
        const source = [post?.idea, post?.title, post || plan.mode === 'creative' ? '' : input.text, ...plan.scenes.map(s => s.title + ' ' + s.text)].join(' ');
        const agent = mode === 'auto' ? undefined : videoWriter(request, current, getState());
        if (agent && mode === 'advanced' && plan.mode === 'local') {
          current = await ensureBrand({ project: current, agent, commit, urls: [post?.sources?.pages, post?.idea] });
        }
        const theme = chooseVideoTheme(current, source, input.instruction, 'auto', 'suggestion' in plan && typeof plan.suggestion === 'string' ? plan.suggestion : undefined);
        if (mode === 'auto') return { ...plan, theme };
        const scenes = await directMotion({ mode, scenes: plan.scenes, project: current, theme, agent, instruction: input.instruction,
          inspect: plans => inspectFrames(python, assets, current.brand, plans) });
        return { ...plan, scenes, theme, motionMode: mode };
      });
      return reply(200, result);
    },
    videoRender({ input, project, reply }: { input: ActionInput; project: Project; reply: ActionContext['reply'] }) {
      only(project);
      if (jobs.size) throw new Error('Un rendu est déjà en cours. Attends sa fin avant de relancer.');
      if (typeof input.voice !== 'string' || (input.voice !== 'none' && !Object.hasOwn(voices, input.voice))) throw new Error('Voix inconnue.');
      const source = validateScenes(input.scenes).map(s => s.title + ' ' + s.text).join(' ');
      const theme = chooseVideoTheme(project, source, input.instruction, input.theme);
      const mode = motionMode(input.motionMode);
      const scenes = storyboard(input.scenes, theme, mode);
      const video = { id: randomUUID(), title: scenes[0].title, voice: input.voice, music: input.music === true,
        scenes, theme, motionMode: mode, date: new Date().toISOString(), status: 'running' };
      const controller = new AbortController();
      commit(next => {
        const owner = next.projects.find(p => p.id === project.id)!;
        owner.videos ??= [];
        owner.videos.unshift(video);
      });
      jobs.set(video.id, { controller, progress: 0 });
      void keepAwake(() => run(project, video, controller)).catch(() => {});
      return reply(202, { id: video.id });
    },
    videoCancel({ project, input }: { project: Project; input: ActionInput }) {
      const job = jobs.get(input.id);
      if (!job || !project.videos?.some(v => v.id === input.id)) throw new Error('Rendu introuvable.');
      job.controller.abort();
    },
    videoRemove({ project, input }: { project: Project; input: ActionInput }) {
      if (!project.videos?.some(v => v.id === input.id) || jobs.has(input.id)) throw new Error('Vidéo indisponible.');
      commit(next => { next.projects.find(p => p.id === project.id)!.videos = project.videos!.filter(v => v.id !== input.id); });
    },
  };
  function discard(id: string) {
    if (!idPattern.test(id)) return;
    if (jobs.has(id)) jobs.get(id)!.controller.abort();
    else void rm(folder(id), { recursive: true, force: true }).catch(() => {});
  }

  // Called after authentication. User input never becomes a path component without validation.
  const serve = createVideoReader(data, getState);
  return { actions, serve, discard, summary: () => ({ ready: ready(), autoInstall: auto(), voices, themes: videoThemes, animations: videoAnimations,
    progress: Object.fromEntries([...jobs].map(([id, job]) => [id, job.progress])) }) };
}

export function createVideoReader(data: string, getState: () => { projects: Pick<Project, 'id' | 'modules' | 'type' | 'videos'>[] }) {
  const assets = join(resolve(process.env.LOCAL_AI_TEAM_VIDEO_ENGINE || join(data, 'video-engine')), 'assets');
  const folder = (id: string) => join(data, 'videos', id);
  return async function serve(req: IncomingMessage, res: ServerResponse, reply: Reply) {
    const params = new URL(req.url!, 'http://localhost').searchParams;
    const project = getState().projects.find(p => p.id === params.get('project'));
    const missing = () => reply(404, { error: 'Export introuvable.' });
    if (!project || !moduleEnabled(project, 'communication')) return missing();
    const voice = params.get('voice'), id = params.get('id'), format = params.get('format');
    let path: string, type: string;
    if (voice && Object.hasOwn(voices, voice)) {
      path = join(assets, voice + '.wav');
      type = 'audio/wav';
    } else {
      if (!id || !format || !idPattern.test(id) || !Object.hasOwn(formats, format) ||
        !project.videos?.some(v => v.id === id && v.status === 'ready')) return missing();
      path = join(folder(id), formats[format as keyof typeof formats][0]);
      type = formats[format as keyof typeof formats][1];
      if (params.has('download')) res.setHeader('Content-Disposition', 'attachment; filename="video-' + id + '.' + format + '"');
    }
    const file = await stat(path).catch(() => null);
    if (!file) return missing();
    const range = req.headers.range;
    const match = /^bytes=(\d+)-(\d*)$/.exec(range || '');
    const start = match ? Number(match[1]) : 0;
    const end = match?.[2] ? Math.min(file.size-1, Number(match[2])) : file.size-1;
    if (range && (!match || start > end)) {
      res.setHeader('Content-Range', 'bytes */' + file.size);
      return reply(416, { error: 'Plage invalide.' });
    }
    if (match) res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + file.size);
    res.writeHead(match ? 206 : 200, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store', 'Accept-Ranges': 'bytes', 'Content-Length': end-start+1 });
    const stream = createReadStream(path, { start, end });
    res.on('close', () => stream.destroy());
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  };
}
