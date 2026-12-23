import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createNotifier } from '../../dist/packages/core/notify.js';

test('notifications pass values as osascript arguments, post the webhook once per event and stay off when disabled', async () => {
  const runs = [];
  const posts = [];
  const run = async (file, args) => { runs.push([file, args]); return ''; };
  const post = async (url, options) => { posts.push([url, JSON.parse(options.body)]); return new Response('ok'); };
  const env = { LOCAL_AI_TEAM_WEBHOOK_URL: 'https://hooks.example.test/T' };
  const notify = createNotifier({ env, platform: 'darwin', run, post, baseUrl: 'http://127.0.0.1:4317' });
  notify({ project: 'Planning', title: '« Jour de repos » prête à valider" & do shell script "x', detail: 'Deux dépôts', path: 'mission/p/t' });
  notify({ project: 'Planning', title: '« Jour de repos » prête à valider" & do shell script "x', detail: 'Deux dépôts', path: 'mission/p/t' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(runs.length, 1, 'le même événement ne notifie qu’une fois');
  const [file, args] = runs[0];
  assert.equal(file, 'osascript');
  assert.deepEqual(args.slice(-3), ['Local AI Team · Planning', '« Jour de repos » prête à valider" & do shell script "x', 'Deux dépôts']);
  assert.ok(args.slice(0, -3).every(arg => !arg.includes('Jour de repos')), 'le titre ne fait jamais partie du script');
  assert.equal(posts.length, 1);
  assert.equal(posts[0][0], 'https://hooks.example.test/T');
  assert.equal(posts[0][1].link, 'http://127.0.0.1:4317/#mission/p/t');
  assert.match(posts[0][1].text, /^Local AI Team · Planning — « Jour de repos »/);

  const silent = createNotifier({ env: { ...env, LOCAL_AI_TEAM_NOTIFY: 'off' }, platform: 'darwin', run, post });
  silent({ title: 'Ignorée' });
  const linux = createNotifier({ env: { LOCAL_AI_TEAM_WEBHOOK_URL: 'http://insecure.test' }, platform: 'linux', run, post });
  linux({ title: 'Sans canal' });
  const tests = createNotifier({ env: { NODE_TEST_CONTEXT: 'child' }, platform: 'darwin', run, post });
  tests({ title: 'Pendant les tests' });
  assert.deepEqual([runs.length, posts.length], [1, 1]);
});
