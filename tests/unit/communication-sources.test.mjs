import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { collectSources, importBrand, pageText, readPage, sourcesFor } from '../../dist/packages/communication/sources.js';
import { createCommunication } from '../../dist/packages/communication/communication.js';

test('web sources are explicit, bounded and reject private DNS answers before connecting', async () => {
  for (const sourcePages of ['http://example.org','https://user@example.org','https://127.1','https://[::1]',
    'https://example.org:8080','https://a.fr https://b.fr https://c.fr https://d.fr']) {
    assert.throws(() => sourcesFor({ sourcePages }));
  }
  for (const address of ['10.0.0.1','127.0.0.1','169.254.169.254','192.168.1.1','::1']) {
    await assert.rejects(readPage('https://example.org', async () => ({ address })), /non publique/);
  }
  const sources = sourcesFor({ sourcePages: 'https://example.org/#intro\nhttps://example.org' });
  const result = await collectSources(sources, [], async href => ({ href, text: pageText('<style>hidden</style><p>A &amp; B</p><script>hidden</script>') }));
  assert.deepEqual(result.pages, [{ href:'https://example.org/', text:'A & B' }]);
  assert.equal(pageText('x'.repeat(10000)).length, 6000);
});

test('website branding uses inline and same-origin linked styles only', async () => {
  const calls = [];
  const brand = await importBrand('https://example.org/home', async href => {
    calls.push(href);
    return { url: new URL(href), body: calls.length === 1 ?
      '<link rel="stylesheet" href="//other.org/theme.css"><link href="/main.css" rel="stylesheet"><style>body{background:var(--bg)}</style>' :
      ':root{--bg:#abc;--primary:rgb(24, 36, 48)} body{font-family:Georgia,serif}' };
  });
  assert.deepEqual(calls, ['https://example.org/home','https://example.org/main.css']);
  assert.deepEqual(brand, { background:'#aabbcc', accent:'#182430', font:'Georgia' });
  await assert.rejects(importBrand('https://example.org', async () => ({ body:'<p>No styles</p>' })), /Aucun style/);
});

test('campaign drafts share committed Git evidence and respect repository scope', async t => {
  const path = await mkdtemp(join(tmpdir(), 'comm-git-'));
  t.after(() => rm(path, { recursive:true, force:true }));
  const git = (...args) => execFileSync('git', ['-C', path, ...args]);
  git('init','-q');
  await writeFile(join(path,'README.md'), 'Document de référence');
  await writeFile(join(path,'.env'), 'SECRET');
  git('add','-f','README.md','.env');
  git('-c','user.name=Test','-c','user.email=test@example.org','commit','-qm','Initial');
  await writeFile(join(path,'README.md'), 'SECRET');
  const sources = sourcesFor({ sourceRepo:'r' });
  await assert.rejects(collectSources(sources, []), /inaccessible/);
  const project = { id:'p', modules:['dev','communication'] };
  const state = { projects:[project], agents:[{ id:'a', project:'p' }], posts:[], inbox:[] };
  const prompts = [];
  let reads = 0;
  const done = Promise.withResolvers();
  const service = createCommunication({ getState:()=>state, now:()=>'', addJournal(){}, capabilitiesFor:()=>({}),
    scopedRepos:()=>{ reads++; return [{ id:'r', name:'Demo', path }]; },
    commit:fn=>{ fn(state); if (state.posts.some(p=>p.error)) done.reject(new Error(state.posts[0].error)); },
    notify:()=>done.resolve(), prompt:async (_, prompt)=>{
      prompts.push(prompt);
      return JSON.stringify({ title:'Titre', text:'Texte', hooks:['A','B','C'] });
    } });
  service.campaign(project, { formats:['release','post'], idea:'Présentation', sources });
  await done.promise;
  assert.equal(reads, 1);
  assert.equal(prompts.length, 2);
  for (const prompt of prompts) {
    assert.match(prompt, /Document de référence/);
    assert.doesNotMatch(prompt, /SECRET/);
  }
  assert.equal(state.posts[0].revision, git('rev-parse','HEAD').toString().trim());
});

test('brand import offers a same-origin PNG logo without fetching third-party images', async () => {
  const calls = [];
  const bytes = Buffer.from('89504e470d0a1a0a','hex');
  const brand = await importBrand('https://example.org/', async href => {
    calls.push(href);
    if (calls.length > 1) return { type:'image/png', bytes };
    return { url:new URL(href), body:'<meta name="theme-color" content="#123"><img src="//cdn.example.org/logo.png"><img alt="Logo" src="/brand.png">' };
  });
  assert.deepEqual(calls, ['https://example.org/','https://example.org/brand.png']);
  assert.equal(brand.accent, '#112233');
  assert.equal(brand.logo, 'data:image/png;base64,' + bytes.toString('base64'));
});

test('three sites provide up to five pages each with no cross-site or recursive navigation', async () => {
  const sources = sourcesFor({ sourcePages:'https://a.fr https://a.fr/docs https://b.fr https://c.fr' });
  const calls = [];
  const { pages } = await collectSources(sources, [], async href => {
    calls.push(href);
    const paths = href === 'https://a.fr/docs' ? [] : new URL(href).pathname === '/' ?
      ['https://other.fr/docs','/docs?delete=1','/blog','/features','/features#top','/about','/docs','/pricing','/admin/docs'] : ['/features/deeper'];
    return { text:'x'.repeat(6000), html:paths.map(path => '<a href="' + path + '">Link</a>').join('') };
  });
  assert.equal(pages.length, 15);
  assert.equal(new Set(calls).size, 15);
  assert.equal(calls.length, 15);
  assert.ok(calls.every(href => /^https:\/\/[abc]\.fr\/(features|about|docs|blog)?$/.test(href)));
  assert.equal(pages.reduce((sum,page)=>sum+page.text.length,0),18000);
});

test('missing discovered pages do not block a draft, legacy URLs stay single-page', async () => {
  const fetchPage = async href => {
    if (href.endsWith('/docs')) throw new Error('404');
    return { text:'Intro', html:'<a href="/docs">Docs</a><a href="/about">About</a>' };
  };
  const sources = sourcesFor({ sourcePages:'https://a.fr' });
  assert.equal((await collectSources(sources, [], fetchPage)).pages.length, 2);
  assert.equal((await collectSources({pages:sources.pages}, [], fetchPage)).pages.length, 1);
});
