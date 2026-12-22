import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const name = 'lat-test-' + randomUUID();
const password = randomUUID();
const docker = (...args) => execFileSync('docker', args, {
  encoding: 'utf8', env: { ...process.env, LOCAL_AI_TEAM_PASSWORD: password },
  stdio: ['ignore', 'pipe', 'inherit'],
}).trim();

async function login() {
  const port = docker('port', name, '4317/tcp').split(':').at(-1);
  const origin = 'http://127.0.0.1:' + port;
  for (let i = 0; i < 80; i++) {
    if (docker('inspect', '-f', '{{.State.Health.Status}}', name) === 'healthy') {
      const login = await fetch(origin + '/api/login', {
        method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ password }),
      });
      assert.equal(login.status, 200);
      const cookie = login.headers.get('set-cookie').split(';')[0];
      const request = async (path, body = undefined) => {
        const response = await fetch(origin + path, {
          method: body ? 'POST' : 'GET', headers: { cookie, origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
        });
        assert.equal(response.status, 200, path);
        return /** @type {Record<string, unknown>} */ (await response.json());
      };
      if ((await request('/api/worker')).online) return request;
    }
    await delay(1000);
  }
  throw new Error('Démarrage du conteneur incomplet.');
}

// This smoke test skips the video engine download and exercises the production API and volume.
docker('version', '--format', '{{.Server.Version}}');
execFileSync('docker', ['build', '-t', name, '.'], { stdio: 'inherit' });
try {
  docker('volume', 'create', name);
  let started = false;
  try {
    docker('run', '-d', '--name', name, '-p', '127.0.0.1::4317', '--health-interval=2s',
      '--health-start-period=5s', '-e', 'LOCAL_AI_TEAM_PASSWORD', '-v', name + ':/data', name, 'node', 'dist/apps/worker/server.js');
    started = true;
    const before = await login();
    const { id } = await before('/api/action', { action: 'project', name: 'Persistance' });
    assert.ok(id);
    docker('restart', name);
    const after = await login();
    const { projects } = await after('/api/projects');
    assert.ok(Array.isArray(projects) && projects.some(project => project.id === id && project.name === 'Persistance'));
    console.log('Connexion, état du worker et persistance vérifiés.');
  } finally {
    if (started) docker('rm', '-f', name);
    docker('volume', 'rm', name);
  }
} finally {
  docker('image', 'rm', name);
}
