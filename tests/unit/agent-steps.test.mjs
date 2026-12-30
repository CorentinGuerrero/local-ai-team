import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { develop } from '../../dist/packages/development/development.js';

test('the step limit keeps the edits and a retry continues with fresh steps instead of starting over', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-steps-'));
  const repo = join(dir, 'repo');
  const bin = join(dir, 'bin');
  const prompts = join(dir, 'prompts');
  const originalPath = process.env.PATH;
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  try {
    await Promise.all([mkdir(repo), mkdir(bin), mkdir(prompts)]);
    git('init', '-q', '-b', 'main');
    await writeFile(join(repo, 'README.md'), Array.from({ length: 300 }, (_, index) => 'Ligne ' + (index + 1)).join('\n') + '\n');
    git('add', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Base');
    // Two reads, one edit, then re-reads until the limit; after the retry, the model finishes.
    const responses = [
      { tool: 'read', repo: 'repo', path: 'README.md' },
      { tool: 'read', repo: 'repo', path: 'README.md', line: 121 },
      { tool: 'edit', repo: 'repo', path: 'README.md', before: 'Ligne 1\n', after: 'Ligne un\n' },
      ...Array.from({ length: 17 }, () => ({ tool: 'list', repo: 'repo', query: 'README' })),
      { tool: 'finish', summary: 'Terminé après la reprise' },
    ];
    for (const [index, response] of responses.entries()) await writeFile(join(dir, 'response-' + index), JSON.stringify(response));
    await writeFile(join(bin, 'claude'), `#!/bin/sh
count=$(ls '${prompts}' | wc -l | tr -d ' ')
cat > '${prompts}/'$count
cat '${dir}/response-'$count
`);
    await chmod(join(bin, 'claude'), 0o700);
    process.env.PATH = bin + delimiter + originalPath;
    const repos = [{ path: repo, id: 'repo', name: 'Fixture' }];
    const developer = { cli: 'claude', agenticDevelopment: true };
    const memoryForFiles = async files => {
      assert.deepEqual(files, [{ repo: 'repo', path: 'README.md' }]);
      return { leçons: ['Leçon du fichier lu'] };
    };
    const stopped = await develop({ title: 'Corriger', memory: { leçons: ['Leçon de la proposition précédente'] } },
      repos, developer, { comment: 'Corriger le fichier' }, memoryForFiles).catch(error => error);
    assert.match(stopped.message, /Limite de 20 étapes.*relance la mission pour continuer/);
    assert.equal(stopped.progress.turn, 20);
    assert.deepEqual(stopped.progress.changes.map(({ path }) => path), ['README.md']);
    assert.deepEqual(stopped.progress.ranges, [[JSON.stringify(['repo', 'README.md']), ['1-120', '121-240']]]);
    const first = await readFile(join(prompts, '0'), 'utf8');
    assert.match(first, /"mémoire":\{"leçons":\["Leçon de la proposition précédente"\]\}/);
    // The next steps continue the conversation: only what is new is sent.
    const second = await readFile(join(prompts, '1'), 'utf8');
    assert.match(second, /"tool":"read"[\s\S]*Ligne 120[\s\S]*"mémoire":\{"leçons":\["Leçon du fichier lu"\],"journal":\[\]\}/);
    const last = await readFile(join(prompts, '19'), 'utf8');
    assert.doesNotMatch(last, /Leçon|Actions disponibles|Ligne 120/);

    const resumed = await develop({ title: 'Modifier', developmentProgress: stopped.progress }, repos, developer);
    assert.equal(resumed.summary, 'Terminé après la reprise');
    assert.match(resumed.changes[0].content, /^Ligne un\nLigne 2\n/);
    assert.equal((await readdir(prompts)).length, 21, 'la reprise ne refait pas les lectures');
    const again = await readFile(join(prompts, '20'), 'utf8');
    assert.match(again, /Actions disponibles[\s\S]*"fichiersLus":\[\{"repo":"repo","path":"README\.md","lignes":"1-120, 121-240"\}\]/);
  } finally {
    process.env.PATH = originalPath;
    await rm(dir, { recursive: true, force: true });
  }
});

test('an unreadable answer is sent back to the agent, and the work survives a conversation that breaks', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-unreadable-'));
  const repo = join(dir, 'repo'), bin = join(dir, 'bin'), prompts = join(dir, 'prompts');
  const originalPath = process.env.PATH;
  const git = (...args) => execFileSync('git', ['-C', repo, ...args]);
  const run = async (cli, responses) => {
    await rm(prompts, { recursive: true, force: true });
    await mkdir(prompts);
    for (const [index, response] of responses.entries()) await writeFile(join(dir, 'response-' + index), typeof response === 'string' ? response : JSON.stringify(response));
    await writeFile(join(bin, cli), `#!/bin/sh
count=$(ls '${prompts}' | wc -l | tr -d ' ')
cat > '${prompts}/'$count
grep -q PANNE '${dir}/response-'$count && exit 1
cat '${dir}/response-'$count
`, { mode: 0o700 });
    const result = await develop({ title: 'Modifier' }, [{ path: repo, id: 'repo', name: 'Fixture' }], { cli, agenticDevelopment: true }).catch(error => error);
    const sent = await Promise.all((await readdir(prompts)).sort((a, b) => a - b).map(name => readFile(join(prompts, name), 'utf8')));
    return { result, sent };
  };
  const read = { tool: 'read', repo: 'repo', path: 'a.js' };
  const edit = { tool: 'edit', repo: 'repo', path: 'a.js', before: '/x/', after: '/\\s/' };
  const broken = '{"tool":"edit","repo":"repo","path":"a.js","before":"/x/","after":"/\\s/"}';
  const finish = { tool: 'finish', summary: 'Fait' };
  try {
    await Promise.all([mkdir(repo), mkdir(bin)]);
    git('init', '-q', '-b', 'main');
    await writeFile(join(repo, 'a.js'), 'const a = /x/;\n');
    git('add', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Base');
    process.env.PATH = bin + delimiter + originalPath;
    assert.throws(() => JSON.parse(broken));

    for (const cli of ['claude', 'copilot']) {
      const { result, sent } = await run(cli, [read, broken, edit, finish]);
      assert.equal(result.changes?.[0].content, 'const a = /\\s/;\n', cli + ' : ' + result.message);
      assert.match(sent[2], /Réponse illisible/);
      // Only Claude keeps a conversation; the others receive the whole context at each step.
      assert.equal(sent[2].includes('Actions disponibles'), cli !== 'claude');
    }

    const stopped = await run('claude', [read, edit, 'non', 'non', 'non']);
    assert.match(stopped.result.message, /JSON invalide/);
    assert.equal(stopped.result.progress.changes.length, 1, 'la modification déjà faite est conservée');

    const recovered = await run('claude', [read, edit, 'PANNE', finish]);
    assert.equal(recovered.result.changes?.[0].path, 'a.js', recovered.result.message);
    assert.match(recovered.sent[3], /Actions disponibles[\s\S]*"fichiersModifiés":\[\{"repo":"repo","path":"a\.js"\}\]/);
  } finally {
    process.env.PATH = originalPath;
    await rm(dir, { recursive: true, force: true });
  }
});

test('step by step, packages are checked before the tests that would install them', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-packages-'));
  const repo = join(dir, 'repo'), bin = join(dir, 'bin'), prompts = join(dir, 'prompts'), ran = join(dir, 'ran');
  const originalPath = process.env.PATH;
  t.after(async () => { process.env.PATH = originalPath; await rm(dir, { recursive: true, force: true }); });
  const git = (...args) => execFileSync('git', ['-C', repo, ...args]);
  await Promise.all([mkdir(repo), mkdir(bin), mkdir(prompts)]);
  git('init', '-q', '-b', 'main');
  await writeFile(join(repo, 'package.json'), '{"dependencies":{}}\n');
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Base');
  const edit = (before, after) => ({ tool: 'edit', repo: 'repo', path: 'package.json', before, after });
  const responses = [{ tool: 'read', repo: 'repo', path: 'package.json' }, edit('{}', '{"invented-package":"1.0.0"}'), { tool: 'test', repo: 'repo' },
    edit('{"invented-package":"1.0.0"}', '{ }'), { tool: 'test', repo: 'repo' }, { tool: 'finish', summary: 'Fait' }];
  for (const [index, response] of responses.entries()) await writeFile(join(dir, 'response-' + index), JSON.stringify(response));
  await writeFile(join(bin, 'claude'), `#!/bin/sh
count=$(ls '${prompts}' | wc -l | tr -d ' ')
cat > '${prompts}/'$count
[ -f '${ran}' ] && cp '${ran}' '${ran}-'$count
cat '${dir}/response-'$count
`, { mode: 0o700 });
  await writeFile(join(bin, 'docker'), `#!/bin/sh
echo "$1" >> '${ran}'
`, { mode: 0o700 });
  process.env.PATH = bin + delimiter + originalPath;
  const asked = [];
  t.mock.method(globalThis, 'fetch', async url => { asked.push(String(url)); return new Response('{}', { status: 404 }); });
  const { summary } = await develop({ title: 'Modifier' }, [{ path: repo, id: 'repo', name: 'Fixture', test: { mode: 'container', image: 'fixture', command: 'true' } }],
    { cli: 'claude', agenticDevelopment: true });
  assert.equal(summary, 'Fait');
  assert.ok(asked.length && asked.every(url => url.includes('invented-package')));
  assert.match(await readFile(join(prompts, '3'), 'utf8'), /Tests non lancés\. Dépendance à corriger[\s\S]*invented-package/);
  const containers = (await readdir(dir)).filter(name => name.startsWith('ran-'));
  assert.deepEqual(containers, ['ran-5'], 'aucun conteneur avant le retrait du paquet');
});
