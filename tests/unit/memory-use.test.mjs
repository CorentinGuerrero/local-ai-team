import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { live } from '../support/live.mjs';
import { renderNodes } from '../support/web.mjs';
import { cleanMemoryUse, mergeMemoryUse, numberedLessons } from '../../dist/packages/core/memory-use.js';
import { lessonOutcomes } from '../../dist/packages/core/project-memory.js';
import { memoryUsePanel } from '../../dist/apps/web/src/panels.js';

const date = '2026-12-30T10:00:00Z';
const sent = [{ id: 'a', text: 'Leçon A' }, { id: 'b', text: 'Leçon B' }];
const use = (id, status, more = {}) => ({ id, text: 'Leçon ' + id, status, note: 'Note ' + status, date, ...more });

test('a review only counts for lessons it was given, once each', () => {
  assert.deepEqual(numberedLessons(['x', 'y']), ['[L1] x', '[L2] y']);
  const kept = cleanMemoryUse([
    { lesson: 'L2', status: 'followed', path: './src/a.js', note: ' Deux\nlignes ' }, { lesson: '[L2]', status: 'missed', path: '', note: '' },
    { lesson: 'L9', status: 'followed', path: '', note: '' }, { lesson: 'L0', status: 'followed' }, { lesson: 'L1', status: 'autre' }, null, 'L1',
  ], sent, date);
  assert.deepEqual(kept, [{ id: 'b', text: 'Leçon B', status: 'followed', date, path: 'src/a.js', note: 'Deux lignes' }]);
  assert.equal(cleanMemoryUse([{ lesson: 'L1', status: 'missed', path: '../../etc/passwd', note: 'x' }], sent, date)[0].path, undefined);
  assert.deepEqual(cleanMemoryUse(undefined, sent, date), []);
});

test('an error found through a lesson stays visible once corrected, and shows again if it returns', () => {
  const fixed = mergeMemoryUse([use('a', 'missed')], [use('a', 'followed'), use('b', 'followed')]);
  assert.deepEqual(fixed.map(item => [item.id, item.status, Boolean(item.caught), item.note]), [['a', 'followed', true, 'Note missed'], ['b', 'followed', false, 'Note followed']]);
  assert.equal(mergeMemoryUse(fixed, [use('a', 'followed')])[0].caught, true);
  assert.deepEqual([mergeMemoryUse(fixed, [use('a', 'missed')])[0]].map(item => [item.status, item.caught]), [['missed', undefined]]);
  const counts = lessonOutcomes([{ memoryUse: fixed }, { memoryUse: [use('a', 'followed')] }, { memoryUse: [use('a', 'followed')], confidential: true }]);
  assert.deepEqual(counts.get('a').use, { followed: 1, caught: 1 });
});

test('the mission says what the memory changed, without markup from the agents', async () => {
  const html = await renderNodes(memoryUsePanel([use('a', 'followed'), use('b', 'followed', { caught: true, note: '<b>x</b>', path: 'src/a.js' })], 2));
  assert.match(html, /Ce que la mémoire a apporté[\s\S]*Oubli corrigé[\s\S]*Appliquée/);
  assert.match(html, /&lt;b&gt;x/);
  assert.match(await renderNodes(memoryUsePanel([], 3)), /aucune leçon mise en jeu/);
  assert.equal(memoryUsePanel([], 0), '');
});

test('a mission records the lesson its review found missed, then corrected', { timeout: 60_000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'lat-use-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const bin = join(dir, 'bin'), web = join(dir, 'web');
  await Promise.all([mkdir(bin), mkdir(web)]);
  await writeFile(join(bin, 'package.json'), '{"type":"module"}\n');
  await writeFile(join(bin, 'claude'), `#!/usr/bin/env node
let prompt = '';
for await (const chunk of process.stdin) prompt += chunk;
const fs = await import('node:fs');
const file = name => new URL(name, import.meta.url);
const repo = fs.readFileSync(file('repo'), 'utf8');
if (prompt.startsWith('Identifie')) console.log(JSON.stringify({ files: [{ repo, path: 'README.md' }] }));
else if (prompt.startsWith('Tu relis')) {
  fs.appendFileSync(file('reviews'), JSON.stringify(prompt) + '\\n');
  const again = fs.existsSync(file('reviewed'));
  fs.writeFileSync(file('reviewed'), '');
  console.log(JSON.stringify({ verdict: again ? 'ready' : 'changes', comment: again ? 'Corrigé.' : 'Titre oublié.', comments: [], suggestions: [], blockers: [], lessons: [],
    memoryUse: prompt.includes('[L1]') ? [{ lesson: 'L1', status: again ? 'followed' : 'missed', path: 'README.md', note: again ? 'Le titre est là.' : 'Le titre manque.' }] : [] }));
} else console.log(JSON.stringify({ summary: 'README', changes: [{ repo, path: 'README.md', content: fs.existsSync(file('reviewed')) ? '# Titre\\n' : 'sans titre\\n' }] }));
`, { mode: 0o700 });
  const git = (...args) => execFileSync('git', ['-C', web, ...args]);
  git('init', '-q', '-b', 'main');
  await writeFile(join(web, 'README.md'), '# Original\n');
  git('add', 'README.md');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Initial');
  const { origin, get } = await live(t, { PATH: bin + delimiter + process.env.PATH, LOCAL_AI_TEAM_NOTIFY: 'off' });
  const act = async (action, fields = {}) => {
    const response = await fetch(origin + '/api/action', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ action, ...fields }) });
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    return body;
  };
  const state = async () => (await get('/api/state')).json();
  const { id: project } = await act('project', { name: 'Mémoire' });
  await act('repo', { project, name: 'web', path: web });
  for (const [name, role] of [['Alex', 'Développeur'], ['Lou', 'Tech lead']]) await act('agent', { project, name, role, cli: 'claude', model: 'sonnet' });
  const initial = await state();
  const [developer, reviewer] = ['Alex', 'Lou'].map(name => initial.agents.find(agent => agent.project === project && agent.name === name).id);
  const repo = initial.repos.find(item => item.project === project).id;
  await writeFile(join(bin, 'repo'), repo);
  const mission = async () => {
    const { id } = await act('task', { project, kind: 'code', title: 'Modifier README.md', instructions: 'Réécrire README.md', developer, reviewer, ['repo:' + repo]: 'on' });
    for (let tries = 0; tries < 800; tries++) {
      const task = (await state()).tasks.find(item => item.id === id);
      if (task.status === 'failed' || task.status === 'ready') return task;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.fail('Mission inachevée');
  };
  const reviews = async () => (await readFile(join(bin, 'reviews'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));

  // Without any lesson, the review is asked nothing more.
  assert.equal((await mission()).status, 'ready');
  assert.ok((await reviews()).every(prompt => !prompt.includes('memoryUse')));

  await rm(join(bin, 'reviewed'));
  await act('lessonAdd', { project, text: 'README.md commence toujours par un titre.' });
  const task = await mission();
  assert.equal(task.status, 'ready', task.error);
  assert.match((await reviews()).at(-1), /\[L1\] README\.md commence toujours par un titre/);
  const final = await state();
  const lesson = final.lessons.find(item => item.project === project && item.status === 'accepted');
  assert.deepEqual(final.lessonOutcomes[lesson.id].use, { followed: 0, caught: 1 });
});
