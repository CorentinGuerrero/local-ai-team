import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { openStateStore } from '../core/storage.mjs';

test('projects use shared services in all three spaces and Dev retains GitHub proposals', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-spaces-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const bin = join(dir, 'bin');
  const repo = join(dir, 'repo');
  const data = join(dir, 'data');
  await Promise.all([mkdir(bin), mkdir(repo), mkdir(data)]);
  const git = (...args) => execFileSync('git', ['-C', repo, ...args]);
  git('init', '-q');
  git('remote', 'add', 'origin', 'https://github.com/acme/example.git');
  await writeFile(join(repo, 'README.md'), 'Fixture Dev\n');
  git('add', 'README.md');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Fixture');
  const ghLog = join(dir, 'gh.log');
  await writeFile(ghLog, '');
  await writeFile(join(bin, 'gh'), `#!/bin/sh
printf '%s\n' "$*" >> "$LOCAL_AI_TEAM_TEST_GH_LOG"
printf '%s' '{"number":4,"title":"Fixture","body":"Texte","state":"open"}'
`, { mode: 0o700 });
  const store = openStateStore(data);
  const old = store.load();
  old.projects.push({ id: 'existing', name: 'Projet historique', description: 'À conserver' });
  old.repos.push({ id: 'legacy-a', project: 'existing', name: 'Appli', path: repo },
    { id: 'legacy-b', project: 'existing', name: 'Site', path: repo });
  old.agents.push({ id: 'legacy-agent', project: 'existing', name: 'Agent historique', repoIds: ['legacy-a'] });
  old.tasks.push({ id: 'legacy-task', project: 'existing', title: 'Mission historique',
    status: 'failed', repos: ['legacy-a', 'legacy-b'], developer: 'legacy-agent' });
  store.save(old);
  store.close();

  const notifications = [];
  const contexts = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === 'https://hooks.example.test/spaces') {
      notifications.push(JSON.parse(options.body));
      return Response.json({ ok: true });
    }
    const { prompt } = JSON.parse(options.body);
    if (prompt.startsWith('Sélectionne les fichiers')) return Response.json({ response: '{"files":[]}' });
    if (prompt.startsWith('Code mode.')) return Response.json({ response: '```js\nconst { notes } = await api.memory.read();\nconsole.log("lu");\nreturn notes.trim();\n```' });
    contexts.push(JSON.parse(prompt.split('\n\n').at(-1)));
    const output = '## Proposition 1 : Résultat\nUn texte à valider.';
    return Response.json({ response: output });
  });
  Object.assign(process.env, {
    LOCAL_AI_TEAM_DATA_DIR: data,
    LOCAL_AI_TEAM_TEST_GH_LOG: ghLog,
    LOCAL_AI_TEAM_WEBHOOK_URL: 'https://hooks.example.test/spaces',
    LOCAL_AI_TEAM_WEBHOOK_IN_TESTS: '1',
    // Code mode starts switched off: an agent without mail to read then works as before it existed.
    LOCAL_AI_TEAM_SANDBOX: 'off',
    PATH: bin + delimiter + process.env.PATH,
  });

  const { server, capabilitiesFor } = await import('../server.mjs');
  const request = (url, payload) => new Promise(resolve => {
    const req = Object.assign(Readable.from(payload ? [JSON.stringify(payload)] : []), {
      method: payload ? 'POST' : 'GET', url,
      headers: { host: 'localhost:4317', origin: 'http://localhost:4317', 'content-type': 'application/json' },
    });
    server.emit('request', req, { setHeader() {}, writeHead(status) { this.status = status; },
      end(body) { resolve([this.status, JSON.parse(body)]); } });
  });
  const state = async () => (await request('/api/state'))[1];
  async function act(payload, expected = 200) {
    const [status, body] = await request('/api/action', payload);
    assert.equal(status, expected, JSON.stringify(body));
    return body;
  }
  // A journal entry notifies once its state change is saved, on a later turn of the event loop: wait for it.
  async function notified(predicate) {
    for (let attempt = 0; attempt < 250 && !notifications.some(predicate); attempt++) await delay(20);
    return notifications.some(predicate);
  }

  async function completed(runId) {
    for (let attempt = 0; attempt < 400; attempt++) {
      const current = await state();
      const run = current.runs.find(item => item.id === runId);
      assert.notEqual(run?.status, 'failed', run?.error);
      if (run?.status === 'done') return current.inbox.find(item => item.run === runId);
      await delay(20);
    }
    assert.fail('L’analyse planifiée ne se termine pas.');
  }

  const loaded = await state();
  const assistant = loaded.assistant.id;
  assert.equal(loaded.assistant.name, 'Mon assistant');
  assert.deepEqual(loaded.projects.map(item => item.id), ['existing']);
  assert.deepEqual(loaded.projects[0].modules, ['dev']);
  assert.equal(loaded.projects[0].description, 'À conserver');
  assert.deepEqual(loaded.repos.map(item => item.id), ['legacy-a', 'legacy-b']);
  assert.deepEqual(loaded.agents[0].repoIds, ['legacy-a']);
  assert.deepEqual(loaded.tasks[0].repos, ['legacy-a', 'legacy-b']);
  const migrated = openStateStore(data);
  const persisted = migrated.load();
  assert.deepEqual(persisted.projects.find(item => item.id === 'existing').modules, ['dev']);
  assert.deepEqual(persisted.projects.filter(item => item.type === 'assistant').map(item => item.id), [assistant]);
  migrated.close();
  assert.deepEqual((await request('/api/projects'))[1].projects.map(item => item.id), ['existing']);
  await act({ action: 'projectRemove', project: assistant, confirm: 'Mon assistant' }, 400);
  await act({ action: 'project', project: assistant, id: assistant, name: 'Renommage', modules: ['dev'] }, 400);
  const mixed = (await act({ action: 'project', name: 'Mixte', modules: ['dev','communication','assistant'] })).id;
  await act({ action: 'project', project: mixed, id: mixed, name: 'Mixte', modules: ['assistant'] });
  await act({ action: 'assistantPrivacy', project: mixed, domains: 'secret.fr' });
  const snapshot = (await request('/api/state'))[1];
  assert.deepEqual(snapshot.projects.find(p => p.id === mixed).confidential.domains, ['secret.fr']);
  assert.ok(!snapshot.assistant.confidential?.domains?.includes('secret.fr'));
  await act({ action: 'projectRemove', project: mixed, confirm: 'Mixte' });
  await act({ action: 'project', name: 'Invalide', modules: [] }, 400);
  await act({ action: 'project', name: 'Sans Git', modules: ['communication'], source: 'local', sourcePath: repo }, 400);

  for (const module of ['dev', 'communication', 'assistant']) {
    await t.test(module, async () => {
      const dev = module === 'dev';
      const personal = module === 'assistant';
      const project = personal ? assistant : dev
        ? (await act({ action: 'project', name: 'Dev et Communication', modules: ['dev', 'communication'] })).id
        : 'existing';
      const action = (action, fields = {}, expected) => act({ action, project, ...fields }, expected);
      if (dev) {
        assert.deepEqual((await state()).projects.find(item => item.id === project).modules, ['dev', 'communication']);
        await action('repo', { name: 'Fixture', path: repo });
      } else if (personal) {
        await action('repo', { name: 'Fixture', path: repo }, 400);
        await action('task', {}, 400);
      } else {
        const originalApi = capabilitiesFor(project, 'legacy-agent');
        await action('project', { id: project, name: 'Projet historique', modules: ['communication'] });
        await action('repo', { name: 'Fixture', path: repo }, 400);
        await action('autonomy', { mode: 'manual' }, 400);
        await assert.rejects(originalApi.github.readIssue('legacy-a', 4), /désactivé/);
        const snapshot = await state();
        assert.deepEqual(snapshot.repos.filter(item => item.project === project).map(item => item.id), ['legacy-a', 'legacy-b']);
        assert.deepEqual(snapshot.tasks.find(item => item.id === 'legacy-task').repos, ['legacy-a', 'legacy-b']);
      }
      const agentName = 'Alex ' + module;
      await action('agent', { name: agentName, role: 'Spécialiste', cli: 'ollama', model: 'fixture' });
      await action('memory', { text: 'Notes pour ' + module });
      await action('lessonAdd', { text: 'Leçon pour ' + module });
      await action('projectBudget', { dailyCalls: '12' });
      const current = await state();
      const bucket = personal ? current.assistant : current.projects.find(item => item.id === project);
      assert.equal(bucket.budget.dailyCalls, 12);
      const agent = current.agents.find(item => item.name === agentName).id;
      const api = capabilitiesFor(project, agent);
      assert.equal(api.memory.read().notes.trim(), 'Notes pour ' + module);
      assert.deepEqual(api.memory.read().lessons.map(item => item.text), ['Leçon pour ' + module]);
      assert.ok(api.journal.list().some(item => item.kind === 'lesson'));
      assert.throws(() => capabilitiesFor(personal ? 'existing' : assistant, agent), /introuvable/);
      const local = api.inbox.propose({ title: 'Proposition ' + module, text: 'Texte' });
      assert.deepEqual(api.inbox.list().map(item => [item.id, item.module, item.kind, item.status]), [[local.id, module, 'proposal', 'pending']]);

      await action('schedule', { title: 'Mission ' + module, agent, day: 'available', active: 'on', proposalMode: dev ? 'off' : 'on' });
      const run = (await state()).runs.find(item => item.project === project);
      const result = await completed(run.id);
      assert.equal(result.project, project);
      assert.equal(result.module, module);
      assert.equal(result.status, 'pending');
      assert.ok(result.text.includes('à valider'));
      await action('decision', { id: result.id, status: 'accepted' });
      assert.equal(api.inbox.list().find(item => item.id === result.id).status, 'accepted');
      assert.ok(api.journal.list().some(item => item.kind === 'decision'));
      assert.ok(await notified(item => item.title.includes('Mission ' + module)));
      if (!dev) {
        assert.equal(api.github, undefined);
        const analysisContext = contexts.at(-1);
        // Discussions belong to every context; a repository context stays a Dev feature.
        await action('discussionSend', { agent, message: 'Bonjour', repo: 'legacy-a' }, 400);
        const thread = (await action('discussionSend', { agent, message: 'Que prépares-tu ?' })).id;
        let turn;
        for (let attempt = 0; attempt < 100 && turn?.status !== 'done'; attempt++) {
          await delay(20);
          turn = (await state()).runs.find(item => item.id === thread);
          assert.notEqual(turn?.status, 'failed', turn?.error);
        }
        assert.equal(turn.module, module);
        assert.ok(turn.discussion.reply);
        assert.equal(contexts.at(-1).module, module);
        await action('discussionDeliver', { id: thread, developer: agent, reviewer: agent }, 400);
        assert.ok(await notified(item => item.link.endsWith('/#inbox/' + project + '/' + result.id)));
        if (!personal) {
          // Removing a discussion removes all its messages.
          const other = (await action('discussionSend', { agent, message: 'Une autre question' })).id;
          for (let attempt = 0; attempt < 100 && (await state()).runs.find(item => item.id === other)?.status !== 'done'; attempt++) await delay(20);
          await action('discussionRemove', { id: other });
          const remaining = await state();
          assert.ok(!remaining.runs.some(item => item.discussion?.id === other));
          assert.ok(remaining.runs.some(item => item.discussion?.id === thread));
          await action('discussionRemove', { id: other }, 400);
        }
        if (personal) {
          // Code mode: the agent reads the API through a sandboxed script and receives only its result.
          process.env.LOCAL_AI_TEAM_SANDBOX = 'quickjs';
          await action('agent', { id: agent, name: agentName, role: 'Spécialiste', cli: 'ollama', model: 'fixture', codeMode: 'on' });
          await action('schedule', { title: 'Script ' + module, agent, day: 'available', active: 'on', proposalMode: 'on' });
          const scripted = (await state()).runs.find(item => item.title === 'Script ' + module);
          await completed(scripted.id);
          const done = (await state()).runs.find(item => item.id === scripted.id);
          assert.equal(done.script.calls, 1);
          assert.deepEqual(done.script.logs, ['lu']);
          assert.equal(done.script.backend, 'quickjs');
          assert.equal(contexts.at(-1).scriptResult, 'Notes pour assistant');
          assert.equal(contexts.at(-1).projects, undefined);
          assert.ok(analysisContext.projects.some(item => item.name === 'Projet historique'));
          assert.throws(() => capabilitiesFor(project, agent, 'dev'), /désactivé/);
        } else {
          assert.deepEqual(analysisContext.activity.repositories, ['Appli', 'Site']);
          await action('agent', { id: 'legacy-agent', name: 'Agent historique', role: 'Membre', cli: 'ollama', model: 'fixture' });
          await action('project', { id: project, name: 'Projet historique', modules: ['dev', 'communication'] });
          assert.deepEqual((await state()).agents.find(item => item.id === 'legacy-agent').repoIds, ['legacy-a']);
          assert.ok(capabilitiesFor(project, 'legacy-agent').github);
        }
        return;
      }

      const communication = capabilitiesFor(project, agent, 'communication');
      assert.equal(communication.github, undefined);
      assert.equal(communication.memory.read().notes, api.memory.read().notes);
      const proposal = communication.inbox.propose({ title: 'Préparer un post', text: 'Brouillon' });
      assert.equal(api.inbox.list().find(item => item.id === proposal.id).module, 'communication');
      const repoId = current.repos.find(item => item.project === project).id;
      const ghCalls = await readFile(ghLog, 'utf8');
      const { id } = await api.github.proposeIssue({ repoId, title: 'Brouillon', text: 'À examiner' });
      const inboxItem = (await state()).inbox.find(item => item.id === id);
      assert.equal(inboxItem.kind, 'github.issue');
      assert.equal(inboxItem.status, 'pending');
      assert.equal(inboxItem.issueDrafts[0].origin, 'acme/example');
      assert.equal(await readFile(ghLog, 'utf8'), ghCalls, 'La proposition ne doit appeler ni gh ni la publication.');
      assert.equal((await api.github.readIssue(repoId, 4)).title, 'Fixture');
      await assert.rejects(api.github.proposeIssue({ repoId: 'other', title: 'Refus', text: 'Texte' }), /inaccessible/);
    });
  }
});

test('sidebar groups modules and keeps the assistant above the project picker', async t => {
  const sidebarNode = { classList: { toggle() {} } };
  const dialogNode = { showModal() {} };
  globalThis.document = { getElementById: id => id === 'sidebar' ? sidebarNode : dialogNode };
  t.after(() => { delete globalThis.document; });
  const { scriptPanel, view } = await import('../public/ui.js');
  const panel = scriptPanel({ code: 'return 1;', attempts: 2, calls: 3, durationMs: 1200, readChars: 40_000, resultChars: 400, backend: 'process', networkIsolated: false, logs: ['<b>'] });
  assert.match(panel, /3 appel\(s\) à l’API · 1,2 s · lu 40\u202f000 car\. · transmis 400 car\. · ≈ 9\u202f900 tokens évités · 2 essais/);
  assert.match(panel, /le réseau du script n’était pas coupé/);
  assert.match(panel, /&lt;b&gt;/);
  assert.match(scriptPanel({ code: 'x', attempts: 3, error: 'boum' }), /Échec après 3 essai\(s\)[\s\S]*boum/);
  const { sidebar, otherPage } = await import('../public/dashboard.js');
  const { openForm } = await import('../public/forms.js');
  const combined = { id: 'app', name: 'Mon projet', modules: ['dev', 'communication'] };
  const communication = { id: 'communication', name: 'Autre projet', modules: ['communication'] };
  const assistant = { id: 'personal-assistant', name: 'Mon assistant', type: 'assistant', modules: [] };
  view.state = { projects: [combined, communication], assistant, agents: [], lessons: [], runs: [], tasks: [], inbox: [
    { id: 'code', project: combined.id, title: 'Proposition de code', status: 'pending' },
    { id: 'post', project: combined.id, module: 'communication', title: 'Proposition de post', status: 'pending' },
    { id: 'mail', project: assistant.id, module: 'assistant', title: 'Proposition de mail', status: 'pending' },
  ] };

  for (const project of [combined, communication, assistant]) {
    Object.assign(view, { project, page: 'overview' });
    sidebar();
    assert.ok(sidebarNode.innerHTML.indexOf('href="#assistant"') < sidebarNode.innerHTML.indexOf('id="project-switch"'));
    assert.doesNotMatch(sidebarNode.innerHTML, /<option value="personal-assistant"/);
    assert.equal(sidebarNode.innerHTML.includes('href="#communication"'), project !== assistant);
    for (const page of ['Dépôts', 'Travaux', 'Workflow GitHub']) {
      assert.equal(sidebarNode.innerHTML.includes(page), project === combined);
    }
    const labels = project === assistant ? ['Mails', 'Assistante', 'Routines', 'À décider', 'Mémoire', 'Comptes'] : ['Agents', 'Planification', 'À décider', 'Mémoire', 'Activité'];
    for (const page of labels) assert.ok(sidebarNode.innerHTML.includes(page), page);
    // The assistant keeps its daily pages first and its settings below; its activity log leaves the menu.
    if (project === assistant) {
      assert.ok(sidebarNode.innerHTML.indexOf('Mails') < sidebarNode.innerHTML.indexOf('Réglages'));
      assert.ok(!sidebarNode.innerHTML.includes('Activité'));
    } else {
      // Projects too: the daily pages come first, the settings below.
      assert.ok(sidebarNode.innerHTML.indexOf('À décider') < sidebarNode.innerHTML.indexOf('Réglages'));
      assert.ok(sidebarNode.innerHTML.indexOf('Réglages') < sidebarNode.innerHTML.indexOf('Agents'));
    }
  }
  assert.match(sidebarNode.innerHTML, /href="#assistant\/agents"/);
  view.project = combined;
  openForm('edit-project');
  assert.match(dialogNode.innerHTML, /name="module-dev" checked/);
  assert.match(dialogNode.innerHTML, /name="module-communication" checked/);

  view.page = 'inbox';
  view.inboxScope = 'communication';
  assert.match(otherPage(), /Proposition de post/);
  assert.doesNotMatch(otherPage(), /Proposition de code/);
  view.inboxScope = 'assistant';
  assert.match(otherPage(), /#inbox\/personal-assistant\/mail/);
  view.inboxScope = 'all';
  assert.match(otherPage(), /Proposition de code/);
  assert.match(otherPage(), /Proposition de mail/);
});
