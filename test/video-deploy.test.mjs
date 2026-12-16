import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';

test('the server image ships a ready video engine outside the persistent volumes', async () => {
  const dockerfile = await readFile(new URL('../Dockerfile', import.meta.url), 'utf8');
  const engine = /LOCAL_AI_TEAM_VIDEO_ENGINE=(\S+)/.exec(dockerfile)?.[1];
  assert.ok(engine);
  assert.doesNotMatch(engine, /^\/(data|repos|home\/node)(\/|$)/);
  assert.match(dockerfile, /apt-get install [^\n]*\bffmpeg\b/);
  assert.match(dockerfile, /COPY --from=ghcr\.io\/astral-sh\/uv:\d+\.\d+\.\d+ \/uv /);
  const setup = dockerfile.indexOf('node scripts/setup-video.mjs');
  assert.ok(setup > dockerfile.indexOf('LOCAL_AI_TEAM_VIDEO_ENGINE='));
  assert.ok(setup < dockerfile.indexOf('USER node'));
  assert.ok(dockerfile.includes('chmod -R a+rX ' + engine), 'the node user must be able to read the engine');
});
