import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { aiTics } from '../communication/communication.mjs';
import { capabilityMethods } from '../agents/sandbox.mjs';
import { openStateStore } from '../core/storage.mjs';

test('the writing check flags em dashes and phrases to avoid', () => {
  assert.deepEqual(aiTics('Un outil — vraiment — utile. Dans un monde où tout va vite, c’est un game changer.'),
    [{ tic: 'Tiret cadratin', count: 2 }, { tic: '« dans un monde où »', count: 1 }, { tic: '« game changer »', count: 1 }]);
  assert.deepEqual(aiTics('Une phrase simple - avec un trait d’union-court.'), []);
});

test('Communication drafts posts and release notes from merged deliveries and ideas, learns the voice, and publishes only after validation', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-communication-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const [bin, repo, data] = ['bin', 'repo', 'data'].map(name => join(dir, name));
  await Promise.all([mkdir(bin), mkdir(repo), mkdir(data)]);
  execFileSync('git', ['-C', repo, 'init', '-q']);
  execFileSync('git', ['-C', repo, 'remote', 'add', 'origin', 'https://github.com/acme/example.git']);
  const ghLog = join(dir, 'gh.log');
  await writeFile(ghLog, '');
  await writeFile(join(bin, 'gh'), `#!/bin/sh
printf '%s\\n' "$*" >> "$LOCAL_AI_TEAM_TEST_GH_LOG"
cat >> "$LOCAL_AI_TEAM_TEST_GH_LOG"
printf '%s' '{"html_url":"https://github.com/acme/example/releases/tag/v1.0.0"}'
`, { mode: 0o700 });
  const store = openStateStore(data);
  const initial = store.load();
  initial.projects.push({ id: 'site', name: 'Local AI Team', description: 'Équipe d’agents locale', modules: ['dev', 'communication'] });
  initial.repos.push({ id: 'repo', project: 'site', name: 'example', path: repo });
  initial.agents.push({ id: 'writer', project: 'site', name: 'Léa', role: 'Rédactrice', cli: 'ollama', model: 'fixture' });
  initial.tasks.push({ id: 'shipped', project: 'site', kind: 'code', title: 'Mémoire d’équipe partagée', summary: 'Les agents retiennent les leçons validées.',
    status: 'done', repos: ['repo'], patches: [{ id: 'repo', sha: 'abc' }], outcomes: { repo: { state: 'merged', url: 'https://github.com/acme/example/pull/7' } } },
  { id: 'open', project: 'site', kind: 'code', title: 'Pas encore fusionnée', status: 'ready', repos: ['repo'], patches: [{ id: 'repo', sha: 'def' }], outcomes: { repo: { state: 'open' } } });
  store.save(initial);
  store.close();

  const prompts = [];
  const hosts = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    hosts.push(new URL(String(url)).hostname);
    const { prompt } = JSON.parse(options.body);
    const context = JSON.parse(prompt.split('\n\n').at(-1));
    prompts.push({ prompt, context });
    const release = /Format : Une note de version/.test(prompt);
    const draft = release ? { title: 'Version 1.0', hooks: [], text: '## Nouveautés\n- Mémoire d’équipe partagée' }
      : context.source?.kind === 'delivery' ? { title: 'Mémoire d’équipe', hooks: ['Mes agents se souviennent.', 'Une leçon, une fois.', 'Fini de répéter.'],
        text: 'Les agents retiennent maintenant les leçons validées — un vrai game changer.' }
        : { title: 'Idée : ' + context.idea, hooks: ['A', 'B', 'C'], text: 'Corps du post sur ' + context.idea + '.' };
    return Response.json({ response: JSON.stringify(draft) });
  });
  Object.assign(process.env, { LOCAL_AI_TEAM_DATA_DIR: data, LOCAL_AI_TEAM_TEST_GH_LOG: ghLog, PATH: bin + delimiter + process.env.PATH });
  const { server, capabilitiesFor } = await import('../server.mjs');
  const request = payload => new Promise(resolve => {
    const req = Object.assign(Readable.from(payload ? [JSON.stringify(payload)] : []), { method: payload ? 'POST' : 'GET', url: payload ? '/api/action' : '/api/state',
      headers: { host: 'localhost:4317', origin: 'http://localhost:4317', 'content-type': 'application/json' } });
    server.emit('request', req, { setHeader() {}, writeHead(status) { this.status = status; }, end(body) { resolve([this.status, JSON.parse(body)]); } });
  });
  const state = async () => (await request())[1];
  const act = async (payload, expected = 200) => {
    const [status, body] = await request({ project: 'site', ...payload });
    assert.equal(status, expected, JSON.stringify(body));
    return body;
  };
  const settled = async count => {
    for (let attempt = 0; attempt < 200; attempt++) {
      const posts = (await state()).posts.filter(post => post.project === 'site');
      assert.ok(!posts.some(post => post.status === 'failed'), JSON.stringify(posts.map(post => post.error)));
      if (posts.length >= count && !posts.some(post => post.status === 'drafting')) return posts;
      await delay(20);
    }
    assert.fail('Les brouillons ne sont pas prêts.');
  };

  // An unmerged mission marked "to announce" waits; a merged one produces a post and a release note.
  assert.deepEqual(await act({ action: 'taskAnnounce', id: 'open' }), { drafts: 0, merged: false });
  assert.deepEqual(await act({ action: 'taskAnnounce', id: 'shipped' }), { drafts: 2, merged: true });
  let posts = await settled(2);
  const post = posts.find(item => item.format === 'post');
  const release = posts.find(item => item.format === 'release');
  assert.equal(post.hooks.length, 3);
  assert.equal(post.source.title, 'Mémoire d’équipe partagée');
  assert.deepEqual(post.source.pulls, ['https://github.com/acme/example/pull/7']);
  assert.deepEqual(post.warnings, [{ tic: 'Tiret cadratin', count: 1 }, { tic: '« game changer »', count: 1 }]);
  let current = await state();
  const drafts = current.inbox.filter(item => item.kind === 'post.draft');
  assert.equal(drafts.length, 2);
  assert.ok(drafts.every(item => item.project === 'site' && item.module === 'communication' && item.status === 'pending'));
  assert.match(drafts.find(item => item.post === post.id).text, /\*\*Tics d’écriture à revoir\*\* : Tiret cadratin, « game changer »/);
  assert.deepEqual(await act({ action: 'taskAnnounce', id: 'shipped' }), { drafts: 0, merged: true });
  assert.equal(prompts.filter(item => item.context.source?.kind === 'delivery').length, 2);

  // The release is created only after the note is kept.
  await act({ action: 'postRelease', id: release.id, tag: 'v1.0.0' }, 400);
  assert.equal(await readFile(ghLog, 'utf8'), '');

  // An idea becomes a draft with three hooks.
  const { id: ideaId } = await act({ action: 'postIdea', format: 'post', idea: 'la mémoire d’équipe' });
  posts = await settled(3);
  assert.deepEqual(posts.find(item => item.id === ideaId).hooks, ['A', 'B', 'C']);
  assert.deepEqual(prompts.at(-1).context.voiceExamples, []);

  // Corrected then kept: the text joins the voice examples used by the next draft.
  await act({ action: 'postEdit', id: post.id, hook: 1 });
  assert.equal((await state()).posts.find(item => item.id === post.id).hook, 1);
  await act({ action: 'postKeep', id: post.id, text: 'Une leçon, une fois.\n\nMes agents retiennent ce que je valide. Je ne répète plus.' });
  current = await state();
  const kept = current.posts.find(item => item.id === post.id);
  assert.equal(kept.status, 'kept');
  assert.equal(kept.edited, true);
  assert.deepEqual(kept.warnings, []);
  assert.equal(current.inbox.find(item => item.post === post.id).status, 'accepted');
  await act({ action: 'postIdea', format: 'post', idea: 'les quotas' });
  await settled(4);
  assert.deepEqual(prompts.at(-1).context.voiceExamples, [{ format: 'post', text: 'Une leçon, une fois.\n\nMes agents retiennent ce que je valide. Je ne répète plus.', corrected: true }]);
  assert.match(prompts.at(-1).prompt, /N’utilise jamais de tiret cadratin/);

  // Inbox decisions apply to the drafts.
  const ideaItem = (await state()).inbox.find(item => item.post === ideaId);
  await act({ action: 'decision', id: ideaItem.id, status: 'dismissed' });
  assert.equal((await state()).posts.find(item => item.id === ideaId).status, 'dismissed');
  const releaseItem = (await state()).inbox.find(item => item.post === release.id);
  await act({ action: 'decision', id: releaseItem.id, status: 'accepted' });
  assert.equal((await state()).posts.find(item => item.id === release.id).status, 'kept');
  assert.equal((await act({ action: 'postRelease', id: release.id, tag: 'v1.0.0' })).url, 'https://github.com/acme/example/releases/tag/v1.0.0');
  const gh = await readFile(ghLog, 'utf8');
  assert.match(gh, /repos\/acme\/example\/releases/);
  assert.match(gh, /"tag_name":"v1\.0\.0","name":"Version 1\.0","body":"## Nouveautés\\n- Mémoire d’équipe partagée"/);
  assert.equal((await state()).posts.find(item => item.id === release.id).status, 'published');

  // A post is marked published by the person; nothing reaches LinkedIn.
  await act({ action: 'postPublished', id: post.id, url: 'https://www.linkedin.com/posts/moi-123' });
  assert.equal((await state()).posts.find(item => item.id === post.id).status, 'published');
  assert.ok(hosts.every(host => host === '127.0.0.1'), hosts.join(','));
  const methods = capabilityMethods(capabilitiesFor('site', 'writer', 'communication'));
  assert.ok(methods.includes('posts.proposeDraft') && methods.includes('posts.examples'));
  assert.ok(!methods.some(method => /publish|linkedin|release/i.test(method)), methods.join(', '));
  assert.equal(capabilitiesFor('site', 'writer', 'dev').posts, undefined);
  assert.equal(capabilitiesFor('site', 'writer', 'communication').posts.examples('post')[0].corrected, true);

  // Without the Communication module, nothing is drafted.
  await act({ action: 'project', id: 'site', name: 'Local AI Team', modules: ['dev'] });
  await act({ action: 'postIdea', format: 'post', idea: 'refusée' }, 400);
});

test('campaign groups pieces and keeps only those still selected', async () => {
  const { createCommunication } = await import('../communication/communication.mjs');
  const project = { id:'p', modules:['communication'] };
  const state = { projects:[project], agents:[{project:'p',id:'a'}], posts:[], inbox:[] };
  const service = createCommunication({ getState:()=>state, commit:fn=>fn(state), now:()=>'', notify(){}, addJournal(){},
    prompt:async()=>JSON.stringify({title:'Titre',text:'Texte',hooks:['A','B','C']}),
    capabilitiesFor:()=>({memory:{read:()=>({notes:''})},journal:{list:()=>[]}}) });
  const id = service.campaign(project,{formats:['post','release','long'],idea:'hello',visual:'image'});
  await delay(0);
  assert.deepEqual(state.inbox.map(i=>i.id),[id]);
  service.removeVisual('p',state.posts[0].id);
  service.dismiss('p',state.posts[1].id);
  service.decide(state,state.inbox[0],'accepted');
  assert.deepEqual(state.posts.map(p=>p.status),['kept','dismissed','kept']);
  assert.equal(state.posts[0].visual,null);
});

test('a campaign carousel is ready with its text, and a failed design keeps the draft', async () => {
  const { createCommunication } = await import('../communication/communication.mjs');
  const project = { id:'p', name:'Projet', modules:['communication'] };
  const state = { projects:[project], agents:[{project:'p',id:'a'}], posts:[], inbox:[] };
  let slides = [{type:'cover',title:'A'},{type:'idea',title:'B'},{type:'cta',title:'C'}];
  const service = createCommunication({ getState:()=>state, commit:fn=>fn(state), now:()=>'', notify(){}, addJournal(){},
    prompt:async(agent,text)=>JSON.stringify(/Construis 5 à 8 slides/.test(text) ? {slides} : {title:'Titre',text:'Texte',hooks:['A','B','C']}),
    capabilitiesFor:()=>({memory:{read:()=>({notes:''})},journal:{list:()=>[]}}) });
  service.campaign(project,{formats:['post'],idea:'hello',visual:'carousel'});
  await delay(5);
  const first = state.posts[0];
  assert.deepEqual([first.status, first.deck.slides.length, first.deckText], ['review', 3, 'A\n\nTexte']);
  slides = [];
  service.campaign(project,{formats:['post'],idea:'hello',visual:'carousel'});
  await delay(5);
  const second = state.posts[0];
  assert.equal(second.status, 'review');
  assert.match(second.deckError, /trop court/);
  slides = first.deck.slides;
  await service.design(project, second.id);
  assert.equal(second.deckError, null);
  assert.equal(second.deck.slides.length, 3);
});
