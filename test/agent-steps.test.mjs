import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { develop } from '../development.mjs';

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
    const stopped = await develop({ title: 'Modifier' }, repos, developer).catch(error => error);
    assert.match(stopped.message, /Limite de 20 étapes.*relance la mission pour continuer/);
    assert.equal(stopped.progress.turn, 20);
    assert.deepEqual(stopped.progress.changes.map(({ path }) => path), ['README.md']);
    assert.deepEqual(stopped.progress.ranges, [[JSON.stringify(['repo', 'README.md']), ['1-120', '121-240']]]);
    const last = await readFile(join(prompts, '19'), 'utf8');
    assert.match(last, /"fichiersLus":\[\{"repo":"repo","path":"README\.md","lignes":"1-120, 121-240"\}\]/);

    const resumed = await develop({ title: 'Modifier', developmentProgress: stopped.progress }, repos, developer);
    assert.equal(resumed.summary, 'Terminé après la reprise');
    assert.match(resumed.changes[0].content, /^Ligne un\nLigne 2\n/);
    assert.equal((await readdir(prompts)).length, 21, 'la reprise ne refait pas les lectures');
  } finally {
    process.env.PATH = originalPath;
    await rm(dir, { recursive: true, force: true });
  }
});
