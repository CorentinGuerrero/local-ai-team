// Compares one agent alone, a direct mission and the team on the same cases. Uses real calls: see README.md.
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { cases, judge, root } from './judge.mjs';

const { values } = parseArgs({ options: { yes: { type: 'boolean' }, model: { type: 'string', default: 'sonnet' }, 'max-calls': { type: 'string', default: '50' },
  out: { type: 'string' }, claude: { type: 'string', default: 'claude' }, case: { type: 'string', multiple: true }, side: { type: 'string', multiple: true } } });
// solo: Claude Code alone. direct: one agent of the app, with its memory and tests. team: developer, then tech lead.
const sides = ['solo', 'direct', 'team'];
if (!values.yes || !values.out) {
  console.log('Cette mesure consomme des appels réels à Claude Code.\nnode evaluation/run.mjs --yes --out <dossier> [--model sonnet] [--max-calls 50] [--case 1-bug] [--side solo|direct|team]');
  process.exit(1);
}
const max = Number(values['max-calls']);
if (!Number.isInteger(max) || max < 1) throw new Error('--max-calls attend un nombre entier positif.');
const selected = values.case || cases;
if (selected.some(id => !cases.includes(id))) throw new Error('Cas inconnu. Disponibles : ' + cases.join(', '));
const wanted = values.side || sides;
if (wanted.some(side => !sides.includes(side))) throw new Error('Mode inconnu. Disponibles : ' + sides.join(', '));
const out = resolve(values.out), bin = join(out, 'bin');
await mkdir(bin, { recursive: true });
const real = values.claude.includes('/') ? resolve(values.claude) : execFileSync('which', [values.claude], { encoding: 'utf8' }).trim();
// Neither side inherits the session this script may have been started from.
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CLAUDECODE|CLAUDE_CODE_|LOCAL_AI_TEAM_)/.test(name)));

// Stands in front of the real CLI for the team: counts calls, and refuses all of them past the limit or after a quota message.
await writeFile(join(bin, 'package.json'), '{"type":"module"}\n');
await writeFile(join(bin, 'claude'), `#!${process.execPath}
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
const out = ${JSON.stringify(out)}, calls = out + '/calls.log', stop = out + '/stopped';
const used = existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\\n').filter(Boolean).length : 0;
if (process.argv.includes('-p')) {
  if (used >= ${max}) writeFileSync(stop, 'Plafond de ${max} appels atteint.');
  if (existsSync(stop)) { console.error('Mesure arrêtée : ' + readFileSync(stop, 'utf8')); process.exit(1); }
  appendFileSync(calls, new Date().toISOString() + '\\n');
}
const child = spawn(${JSON.stringify(real)}, process.argv.slice(2), { stdio: ['inherit', 'pipe', 'pipe'] });
let text = '';
child.stdout.on('data', data => { text += data; process.stdout.write(data); });
child.stderr.on('data', data => { text += data; process.stderr.write(data); });
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => child.kill(signal));
child.on('close', code => {
  if (code !== 0 && /usage limit|rate limit|hit your .*limit/i.test(text)) writeFileSync(stop, 'Limite de quota.');
  process.exitCode = code ?? 1;
});
`, { mode: 0o700 });

const stopped = () => existsSync(join(out, 'stopped')) && readFileSync(join(out, 'stopped'), 'utf8');
const brief = async id => {
  const [title, ...text] = (await readFile(join(root, 'cases', id, 'brief.md'), 'utf8')).trim().split('\n');
  return { title, instructions: text.join('\n') };
};
async function project(dir) {
  await cp(join(root, 'project'), dir, { recursive: true });
  const git = (...args) => execFileSync('git', ['-C', dir, ...args]);
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('-c', 'user.name=Evaluation', '-c', 'user.email=evaluation@example.invalid', 'commit', '-qm', 'Initial');
}
const usageOf = entries => entries.reduce((sum, entry) => ({ calls: sum.calls + (entry.calls || 1), input: sum.input + entry.input, cached: sum.cached + (entry.cached || 0),
  output: sum.output + entry.output, usd: sum.usd + (entry.usd || 0) }), { calls: 0, input: 0, cached: 0, output: 0, usd: 0 });

async function solo(id, dir) {
  const { title, instructions } = await brief(id);
  const tools = 'Read,Edit,Write,Glob,Grep,Bash';
  const child = spawn(real, ['-p', '--strict-mcp-config', '--setting-sources', '', '--no-session-persistence', '--disable-slash-commands', '--model', values.model,
    '--tools', tools, '--allowedTools', 'Read,Edit,Write,Glob,Grep,Bash(npm test),Bash(node --test:*)', '--permission-mode', 'dontAsk', '--output-format', 'json'],
  { cwd: dir, env, stdio: ['pipe', 'pipe', 'pipe'], timeout: 20 * 60_000 });
  let stdout = '', stderr = '';
  child.stdout.on('data', data => { stdout += data; });
  child.stderr.on('data', data => { stderr += data; });
  child.stdin.end(title + '\n\n' + instructions + '\n\nRéalise ce changement dans ce dépôt, puis vérifie-le avec npm test.');
  const [code] = await once(child, 'close');
  let answer;
  try { answer = JSON.parse(stdout); } catch { answer = {}; }
  if (code !== 0 && /usage limit|rate limit|hit your .*limit/i.test(stdout + stderr)) await writeFile(join(out, 'stopped'), 'Limite de quota.');
  const usage = answer.usage || {}, cached = usage.cache_read_input_tokens || 0;
  return { status: code === 0 && !answer.is_error ? 'ready' : 'failed', error: code === 0 ? undefined : (stderr || String(answer.result || '')).slice(-300), corrections: 0,
    usage: { calls: 1, turns: answer.num_turns, input: (usage.input_tokens || 0) + (usage.cache_creation_input_tokens || 0) + cached, cached, output: usage.output_tokens || 0, usd: answer.total_cost_usd || 0 },
    models: Object.keys(answer.modelUsage || {}) };
}

async function team(id, dir, direct = false) {
  const { supervise } = await import('../dist/apps/worker/supervisor.js');
  const { openStateStore } = await import('../dist/packages/database/storage.js');
  const { roleSkills } = await import('../dist/packages/agents/skills.js');
  const skills = role => Object.fromEntries(roleSkills(role).map(id => ['skill:' + id, 'on']));
  const data = await mkdtemp(join(tmpdir(), 'lat-eval-data-'));
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise(done => socket.close(done));
  const service = supervise({ ...env, PATH: bin + delimiter + env.PATH, PORT: String(port), LOCAL_AI_TEAM_MODE: 'local', LOCAL_AI_TEAM_DATA_DIR: data, LOCAL_AI_TEAM_NOTIFY: 'off' });
  const origin = 'http://127.0.0.1:' + port;
  const act = async (action, fields) => {
    const response = await fetch(origin + '/api/action', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ action, ...fields }) });
    const body = await response.json();
    if (!response.ok) throw new Error(action + ' : ' + JSON.stringify(body));
    return body;
  };
  const state = async () => (await fetch(origin + '/api/state')).json();
  let task;
  try {
    for (let tries = 0; ; tries++) {
      if (await fetch(origin + '/api/worker').then(response => response.json()).then(value => value.online, () => false)) break;
      if (tries > 200) throw new Error('Le service ne démarre pas.');
      await delay(100);
    }
    const { id: projectId } = await act('project', { name: 'Boutique' });
    await act('repo', { project: projectId, name: 'boutique', path: dir });
    // Same presets as « Préparer l’équipe », without its extra connection call.
    await act('agent', { project: projectId, name: 'Camille', role: 'Développeur', ...skills('Développeur'), cli: 'claude', model: values.model, timeoutMinutes: '15', developmentMode: 'auto', instructions: 'Implémente les critères, préserve les données et documente les tests exécutés.' });
    await act('agent', { project: projectId, name: 'Sam', role: 'Tech Lead', ...skills('Tech Lead'), cli: 'claude', model: values.model, timeoutMinutes: '15', developmentMode: 'auto', instructions: 'Relis les changements et les tests. Signale les régressions et justifie ton verdict.' });
    const before = await state(), mine = list => list.filter(item => item.project === projectId);
    const [repo] = mine(before.repos), [developer, reviewer] = ['Camille', 'Sam'].map(name => mine(before.agents).find(agent => agent.name === name).id);
    await act('repoTest', { project: projectId, id: repo.id, mode: 'container', image: 'node:22-alpine', command: 'node --test' });
    for (const text of JSON.parse(await readFile(join(root, 'memory.json'), 'utf8'))) await act('lessonAdd', { project: projectId, text });
    const mission = await act('task', { project: projectId, kind: 'code', ...await brief(id), developer, ...(direct ? { direct: 'on' } : { reviewer }), ['repo:' + repo.id]: 'on' });
    const limit = Date.now() + 45 * 60_000;
    do {
      await delay(1000);
      task = (await state()).tasks.find(item => item.id === mission.id);
    } while (!['ready', 'failed', 'changes', 'canceled'].includes(task.status) && Date.now() < limit && !(stopped() && task.status === 'queued'));
  } finally {
    const exits = [service.api, service.worker].filter(child => child && child.exitCode === null && !child.signalCode).map(child => once(child, 'exit'));
    service.stop(0);
    await Promise.all(exits);
  }
  const store = openStateStore(data);
  try {
    const saved = store.load(), full = saved.tasks.find(item => item.id === task.id), usage = [...store.usageHistory(), ...(saved.usage || [])];
    await writeFile(join(out, id + (direct ? '-direct.json' : '-team.json')), JSON.stringify({ task: full, usage }, null, 2));
    for (const patch of full.patches || []) {
      if (patch.diff?.trim()) execFileSync('git', ['-C', dir, 'apply', '-'], { input: patch.diff.endsWith('\n') ? patch.diff : patch.diff + '\n' });
    }
    return { status: full.status, error: full.error, corrections: Math.max(0, (full.events || []).filter(event => event.label === 'Revue').length - 1),
      usage: usageOf(usage.filter(entry => !entry.estimated)), memoryUse: full.memoryUse, models: [values.model] };
  } finally { store.close(); await rm(data, { recursive: true, force: true }); }
}

const results = [];
for (const [index, id] of selected.entries()) {
  // The order alternates, so that neither side always runs first.
  for (const side of index % 2 ? [...wanted].reverse() : wanted) {
    if (stopped()) { results.push({ id, side, status: 'not-run', reason: stopped() }); continue; }
    const dir = join(out, id + '-' + side);
    await mkdir(dir);
    await project(dir);
    const start = Date.now();
    let result;
    try { result = await (side === 'solo' ? solo(id, dir) : team(id, dir, side === 'direct')); }
    catch (error) { result = { status: 'error', error: String(error.message).slice(0, 500) }; }
    const seconds = Math.round((Date.now() - start) / 1000);
    results.push({ id, side, ...result, seconds, verdict: await judge(id, dir) });
    await writeFile(join(out, 'results.json'), JSON.stringify({ date: new Date().toISOString(), requested: values.model, cli: execFileSync(real, ['--version'], { encoding: 'utf8' }).trim(), results }, null, 2));
    console.log(JSON.stringify(results.at(-1)));
  }
}
if (stopped()) console.log('Arrêt : ' + stopped());
process.exit(0);
