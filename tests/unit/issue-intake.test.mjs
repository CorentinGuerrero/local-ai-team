import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import { publishWithIntake } from '../../dist/packages/development/github.js';

test('une issue validée reçoit le label du workflow selon le choix de publication', async t => {
  const bin = await mkdtemp(join(tmpdir(), 'intake-'));
  const log = join(bin, 'calls.log');
  const path = process.env.PATH;
  t.after(async () => { process.env.PATH = path; await rm(bin, { recursive: true, force: true }); });
  await writeFile(join(bin, 'gh'), `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const endpoint = args.at(-1);
const input = args.includes('--input') ? JSON.parse(fs.readFileSync(0, 'utf8')) : null;
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ endpoint, input }) + '\\n');
if (endpoint === 'user') console.log('{"login":"fixture"}');
else if (endpoint.includes('/issues?')) console.log('[[]]');
else if (input && endpoint.endsWith('/issues')) console.log('{"html_url":"https://github.com/acme/web/issues/7"}');
else console.log('{}');
`);
  await chmod(join(bin, 'gh'), 0o700);
  process.env.PATH = bin + delimiter + path;

  const pending = { origin: 'acme/web', title: 'Titre', text: 'Texte', date: '2026-01-01T00:00:00Z' };
  const project = (mode, issueSource) => ({ autonomy: { mode, issueSource, label: 'equipe', repos: ['web'] } });
  const publish = async (config, choice) => {
    await writeFile(log, '');
    await publishWithIntake(config, 'web', { id: 'p' }, pending, choice, ['atelier-proposal']);
    const calls = (await readFile(log, 'utf8')).trim().split('\n').map(JSON.parse).filter(call => call.input);
    return {
      created: calls.find(call => call.endpoint === 'repos/acme/web/issues').input.labels || [],
      added: calls.filter(call => call.endpoint === 'repos/acme/web/issues/7/labels').flatMap(call => call.input.labels),
    };
  };

  assert.deepEqual(await publish(project('draft'), 'on'), { created: ['atelier-proposal'], added: ['equipe'] });
  assert.deepEqual(await publish(project('draft'), 'off'), { created: ['atelier-proposal'], added: [] });
  assert.deepEqual(await publish(project('manual'), undefined), { created: ['atelier-proposal'], added: [] });
  assert.deepEqual(await publish(project('merge', 'unassigned'), 'on'), { created: [], added: [] });
  assert.deepEqual(await publish(project('merge', 'unassigned'), 'off'), { created: ['atelier-proposal'], added: [] });
  await assert.rejects(publish(project('manual'), 'on'), /plus disponible/);
});
