import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';

test('projects can associate a local repository or clone GitHub without overwriting folders', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'local-ai-team-project-'));
  const previous = { ...process.env };
  try {
    const bin = join(tmp, 'bin');
    const fixture = join(tmp, 'fixture');
    const clones = join(tmp, 'clones');
    const log = join(tmp, 'clone.log');
    await mkdir(bin);
    await mkdir(fixture);
    await mkdir(clones);
    const git = (...args) => execFileSync('git', ['-C', fixture, ...args], { encoding: 'utf8' }).trim();
    const realGit = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
    git('init', '-q');
    await writeFile(join(fixture, 'README.md'), 'fixture');
    git('add', 'README.md');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Initial');
    await writeFile(join(bin, 'git'), `#!/bin/sh
if [ "$3" = clone ]; then
  for arg do last="$arg"; done
  printf '%s\\n' "$*" >> "$LOCAL_AI_TEAM_CLONE_LOG"
  if [ "$LOCAL_AI_TEAM_CLONE_FAIL" = yes ]; then echo "clone failed" >&2; exit 1; fi
  exec "$LOCAL_AI_TEAM_REAL_GIT" clone -- "$LOCAL_AI_TEAM_CLONE_FIXTURE" "$last"
fi
exec "$LOCAL_AI_TEAM_REAL_GIT" "$@"
`, { mode: 0o700 });
    await writeFile(join(bin, 'osascript'), '#!/bin/sh\nprintf "%s\\n" "$LOCAL_AI_TEAM_CLONE_FIXTURE"\n', { mode: 0o700 });
    Object.assign(process.env, {
      PATH: bin + delimiter + previous.PATH, LOCAL_AI_TEAM_DATA_DIR: join(tmp, 'storage'),
      LOCAL_AI_TEAM_REAL_GIT: realGit, LOCAL_AI_TEAM_CLONE_FIXTURE: fixture, LOCAL_AI_TEAM_CLONE_LOG: log,
    });
    delete process.env.LOCAL_AI_TEAM_CLONE_FAIL;
    const { server } = await import('../server.mjs');
    const request = (url, payload) => new Promise(done => {
      const req = Object.assign(Readable.from(payload ? [JSON.stringify(payload)] : []), { method: payload ? 'POST' : 'GET', url, headers: {
        host: 'localhost:4317', origin: 'http://localhost:4317', 'content-type': 'application/json',
      } });
      server.emit('request', req, { setHeader() {}, writeHead(status) { this.status = status; }, end(body) { done([this.status, JSON.parse(body)]); } });
    });
    const create = fields => request('/api/action', { action: 'project', ...fields });
    const state = async () => (await request('/api/state'))[1];
    if (process.platform === 'darwin') {
      assert.equal((await request('/api/action', { action: 'chooseFolder' }))[1].path, fixture);
    }

    let [status] = await create({ name: 'Local', source: 'local', sourcePath: fixture });
    assert.equal(status, 200);
    let current = await state();
    assert.equal(current.repos[0].path, await realpath(fixture));
    assert.equal(current.repos[0].project, current.projects[0].id);
    [status] = await create({ name: 'Invalide', source: 'local', sourcePath: clones });
    assert.equal(status, 400);
    assert.equal((await state()).projects.length, 1);
    [status] = await create({ name: 'Invalide', source: 'github', sourcePath: clones, githubUrl: 'https://other.example/repo' });
    assert.equal(status, 400);

    const url = 'https://github.com/acme/demo.git';
    [status] = await create({ name: 'GitHub', source: 'github', sourcePath: clones, githubUrl: url });
    assert.equal(status, 200);
    current = await state();
    assert.equal(current.repos[1].name, 'acme/demo');
    assert.equal(current.repos[1].path, join(clones, 'demo'));
    assert.equal(await readFile(join(clones, 'demo', 'README.md'), 'utf8'), 'fixture');
    assert.match(await readFile(log, 'utf8'), /clone -- https:\/\/github\.com\/acme\/demo\.git/);
    await writeFile(join(clones, 'demo', 'keep.txt'), 'ne pas écraser');
    const [collision, error] = await create({ name: 'Collision', source: 'github', sourcePath: clones, githubUrl: url });
    assert.equal(collision, 400);
    assert.match(error.error, /existe déjà/);
    assert.equal(await readFile(join(clones, 'demo', 'keep.txt'), 'utf8'), 'ne pas écraser');
    process.env.LOCAL_AI_TEAM_CLONE_FAIL = 'yes';
    const [failed, failure] = await create({ name: 'Échec', source: 'github', sourcePath: clones, githubUrl: 'https://github.com/acme/failure' });
    assert.equal(failed, 400);
    assert.match(failure.error, /clone failed/);
    assert.equal((await state()).projects.length, 2);
  } finally {
    for (const key of ['PATH', 'LOCAL_AI_TEAM_DATA_DIR', 'LOCAL_AI_TEAM_REAL_GIT', 'LOCAL_AI_TEAM_CLONE_FIXTURE', 'LOCAL_AI_TEAM_CLONE_LOG', 'LOCAL_AI_TEAM_CLONE_FAIL']) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
    await rm(tmp, { recursive: true, force: true });
  }
});
