import { captureDialog, renderDetail, renderNodes, renderPage } from '../support/web.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

// Dialog actions share the same workspace state as the Vue page components.
const dialogNode = { showModal() {}, querySelector: () => null };
globalThis.document = { getElementById: id => id === 'dialog' ? dialogNode : { classList: { toggle() {} } } };
const { view } = await import('../../dist/apps/web/src/ui.js');

const { decisionEntries, waitingFor, weeklyReviewSection } = await import('../../dist/apps/web/src/dashboard.js');
const readDialog = await captureDialog();
const { openForm, takeoverField} = await import('../../dist/apps/web/src/forms.js');
const { objectivePage, taskDetail } = await import('../../dist/apps/web/src/missions.js');

const project = { id: 'p', name: 'Planning', modules: ['dev'], objectiveMode: 'draft' };
const other = { id: 'o', name: 'Site', modules: ['dev'] };
const agents = [{ id: 'dev', project: 'p', name: 'Camille', role: 'Développeur', cli: 'codex' }, { id: 'tl', project: 'p', name: 'Sam', role: 'Tech Lead', cli: 'claude' }];
function reset() {
  view.state = { projects: [project, other], agents, lessons: [], schedules: [], journal: [], posts: [],
    repos: [{ id: 'web', project: 'p', name: 'acme/web', path: '/tmp/web' }],
    runs: [{ id: 'goal', project: 'p', agent: 'tl', title: 'Jour de repos', status: 'done', date: '2026-12-10T09:00:00Z', objective: { plan: 'Plan', question: 'Quel texte ?' } }],
    tasks: [{ id: 't1', project: 'p', kind: 'code', title: 'Corriger le cache', status: 'ready', repos: ['web'], attempt: 1, developer: 'dev', reviewer: 'tl', date: '2026-12-10T10:00:00Z' }],
    inbox: [{ id: 'i1', project: 'p', agent: 'tl', title: 'Proposer un export', status: 'pending', text: '' },
      { id: 'i2', project: 'o', agent: 'tl', title: 'Revoir le README', status: 'pending', text: '' }] };
  Object.assign(view, { project, page: 'inbox', filter: 'pending', inboxScope: 'project' });
}

test('phone styles: wide content scrolls in its box, buttons wrap, headings shrink', async () => {
  const { readFile } = await import('node:fs/promises');
  const css = await readFile(new URL('../../apps/web/static/style.css', import.meta.url), 'utf8');
  const blocks = [...css.matchAll(/@media \(max-width: 660px\) \{([\s\S]*?)\n\}/g)].map(match => match[1]);
  const phone = blocks.join('\n');
  assert.match(phone, /\.btn \{ white-space: normal;/);
  assert.match(phone, /\.decision-row \{ flex-wrap: wrap;/);
  assert.match(phone, /\.prose \.table-wrap[^{]*\{[^}]*overflow-x: auto/);
  assert.match(phone, /\.hero h1, \.studio-copy h1 \{ font-size: clamp\(26px/);
  assert.match(phone, /\.mobile-menu \{ display: grid; \}/);
});

test('the weekly review shows comparison and links, or says the data is insufficient', async () => {
  reset();
  const items = { launched: [{ type: 'mission', id: 't1', title: 'Corriger <b>' }], merged: [], verified: [{ type: 'objective', id: 'goal', title: 'Objectif' }] };
  view.state.reviews = { p: { enough: true, current: { launched: 1, merged: 0, verified: 1, items }, previous: { launched: 0, merged: 0, verified: 0 },
    change: { launched: 1, merged: 0, verified: 1 }, needsAttention: [{ type: 'mission', id: 't1', title: 'Corriger <b>' }] } };
  const html = await renderNodes(weeklyReviewSection());
  assert.match(html, /Bilan de la semaine/);
  assert.match(html, /Semaine précédente : 0 · \+1/);
  assert.match(html, /Corriger &lt;b&gt;/);
  assert.doesNotMatch(html, /<b>/);
  assert.match(html, /href="#[^"]*t1/);
  assert.match(html, /href="#[^"]*goal/);
  view.state.reviews = { p: { enough: false } };
  assert.match(await renderNodes(weeklyReviewSection()), /Données insuffisantes/);
  // Stuck mission with no recent activity: still shown with its link.
  view.state.reviews = { p: { enough: false, needsAttention: [{ type: 'mission', id: 'old1', title: 'Bloquée' }] } };
  const stuck = await renderNodes(weeklyReviewSection());
  assert.match(stuck, /Données insuffisantes/);
  assert.match(stuck, /href="#[^"]*old1/);
  assert.match(stuck, /Demande une intervention/);
  // Previous-week results link back to their origin, distinguished from this week.
  const none = { launched: [], merged: [], verified: [] };
  view.state.reviews = { p: { enough: true, current: { launched: 0, merged: 0, verified: 0, items: none },
    previous: { launched: 0, merged: 1, verified: 0, items: { ...none, merged: [{ type: 'mission', id: 'prev1', title: 'Ancienne' }] } },
    change: { launched: 0, merged: -1, verified: 0 }, needsAttention: [] } };
  const previousHtml = await renderNodes(weeklyReviewSection());
  assert.match(previousHtml, /Semaine précédente : <a href="#[^"]*prev1[^>]*>Ancienne/);
  assert.doesNotMatch(previousHtml, /Cette semaine :/);
  view.state.reviews = undefined;
  assert.equal(weeklyReviewSection(), '');
});

test('« À décider » gathers plans, missions and proposals, with quick and grouped decisions', async () => {
  reset();
  const page = await renderPage();
  assert.match(page, /<h1>À décider<\/h1>/);
  assert.match(page, /Plans et missions[\s\S]*Jour de repos[\s\S]*Corriger le cache/);
  assert.match(page, /data-action="batch-decision" data-status="accepted" disabled/);
  assert.match(page, /data-decision="i1" data-project="p"[\s\S]*data-select[\s\S]*data-action="quick-decision" data-status="dismissed"[\s\S]*data-status="accepted"/);
  assert.doesNotMatch(page, /Revoir le README/);
  assert.match(page, /<kbd>j<\/kbd>/);
  // Across projects, each row keeps its own project for the decision.
  view.inboxScope = 'all';
  const all = await renderPage();
  assert.match(all, /data-decision="i2" data-project="o"/);
  assert.doesNotMatch(all, /Plans et missions/);
  // Decided proposals have neither selection nor quick actions.
  view.filter = 'accepted';
  view.state.inbox[0].status = 'accepted';
  assert.doesNotMatch(await renderPage(), /data-select|batch-decision/);
});

test('other projects’ decisions: typed, aged, deduplicated, linked, and private spaces stay out', async () => {
  reset();
  const now = Date.parse('2026-12-15T12:00:00Z');
  assert.equal(waitingFor('2026-12-15T11:30:00Z', now), 'depuis moins d’1 h');
  assert.equal(waitingFor('2026-12-15T07:00:00Z', now), 'depuis 5 h');
  assert.equal(waitingFor('2026-12-10T12:00:00Z', now), 'depuis 5 j');
  assert.equal(waitingFor(undefined, now), '');
  assert.equal(waitingFor('2027-01-01T00:00:00Z', now), '');
  const secret = { id: 's', name: 'Perso', type: 'assistant', modules: ['dev'] };
  const sample = { id: 'x', name: 'Démo', modules: ['dev'], sample: true };
  view.state.projects.push(secret, sample);
  view.state.runs.push({ id: 'g2', project: 'o', agent: 'tl', title: 'Refaire le site', status: 'done', date: '2026-12-12T12:00:00Z', objective: { plan: 'P', question: 'Quelle couleur ?' } },
    { id: 'g3', project: 's', agent: 'tl', title: 'Secret', status: 'done', date: '2026-12-01T00:00:00Z', objective: { plan: 'P' } });
  view.state.tasks.push({ id: 't2', project: 'o', kind: 'code', title: 'Corriger le build', status: 'changes', retryTests: true, repos: [], developer: 'dev', reviewer: 'tl', date: '2026-12-11T12:00:00Z' },
    { id: 't3', project: 'x', kind: 'code', title: 'Démo', status: 'ready', repos: [], developer: 'dev', reviewer: 'tl', date: '2026-12-01T00:00:00Z' });
  view.state.inbox.push({ ...view.state.inbox[1], date: '2026-12-14T12:00:00Z' }, // same id twice
    { id: 'i3', project: 'o', module: 'assistant', agent: 'tl', title: 'Répondre à Marie', status: 'pending', text: '', date: '2026-12-01T00:00:00Z' },
    { id: 'i4', project: 'o', agent: 'tl', title: 'Déjà traitée', status: 'accepted', text: '' },
    { id: 'i5', project: 'o', agent: 'tl', title: 'Rapport sécurité secret', status: 'pending', confidential: true, text: '', date: '2026-12-02T00:00:00Z' });
  const entries = decisionEntries(now);
  assert.deepEqual(entries.map(entry => [entry.type, entry.id, entry.kind, entry.age]), [
    ['mission', 't2', 'blocage', 'depuis 4 j'],
    ['objectif', 'g2', 'arbitrage', 'depuis 3 j'],
    ['proposition', 'i2', 'validation', 'depuis 24 h'],
  ]);
  // Confidential missions never leak, and a blocked mission ages from blockedSince.
  view.state.tasks.push({ id: 't4', project: 'o', kind: 'code', title: 'Correctif sécurité', status: 'changes', retryTests: true, confidential: true, error: 'faille XYZ', repos: [], developer: 'dev', reviewer: 'tl', date: '2026-12-01T00:00:00Z' });
  assert.equal(decisionEntries(now).some(entry => entry.id === 't4'), false);
  view.page = 'overview';
  assert.doesNotMatch(await renderPage('overview'), /faille XYZ|Correctif sécurité/);
  view.state.tasks.find(task => task.id === 't2').blockedSince = '2026-12-15T11:00:00Z';
  const recent = decisionEntries(now);
  assert.equal(recent.find(entry => entry.id === 't2').age, 'depuis 1 h');
  assert.equal(recent.at(-1).id, 't2');
  delete view.state.tasks.find(task => task.id === 't2').blockedSince;
  // The dated duplicate wins whatever the order.
  view.state.inbox.reverse();
  assert.equal(decisionEntries(now).find(entry => entry.id === 'i2').age, 'depuis 24 h');
  view.state.inbox.reverse();
  // A resolved request leaves the list on the next computation.
  view.state.inbox.filter(item => item.id === 'i2').forEach(item => { item.status = 'accepted'; });
  assert.equal(decisionEntries(now).some(entry => entry.id === 'i2'), false);
  view.state.inbox.filter(item => item.id === 'i2').forEach(item => { item.status = 'pending'; });
  view.page = 'overview';
  const html = await renderPage('overview');
  assert.match(html, /href="#mission\/o\/t2"/);
  assert.match(html, /href="#objectif\/o\/g2"/);
  assert.match(html, /href="#inbox\/o\/i2"/);
  assert.match(html, /Blocage · Site · Tests bloqués/);
  assert.doesNotMatch(html, /Secret|Démo|Répondre à Marie|Déjà traitée|Rapport sécurité secret/);
  assert.equal((html.match(/Revoir le README/g) || []).length, 1);
});

test('the home page asks what to do once the team is ready, and offers the setup before', async () => {
  reset();
  view.page = 'overview';
  view.state.onboardingVersion = 1;
  const home = await renderPage('overview');
  assert.match(home, /id="ask-form"[\s\S]*Que veux-tu faire[\s\S]*exécuté jusqu’à une PR brouillon[\s\S]*name="intent"/);
  assert.doesNotMatch(home, /Préparer le projet/);
  view.state.agents = agents.slice(0, 1);
  const setup = await renderPage('overview');
  assert.doesNotMatch(setup, /id="ask-form"/);
  assert.match(setup, /data-action="setup-project"/);
});

test('objectives and code missions share Travaux, and the agent form keeps rare settings folded', async () => {
  reset();
  view.page = 'work';
  const work = await renderPage();
  assert.match(work, /<h1>Travaux<\/h1>[\s\S]*Objectifs[\s\S]*Jour de repos[\s\S]*Missions de code[\s\S]*Corriger le cache/);
  assert.match(work, /data-action="goal-new"/);
  // A new agent starts in auto; an agent saved before the modes shows what it did until then.
  openForm('agent');
  assert.match(await readDialog(), /<details class="advanced"><summary>Options avancées<\/summary>[\s\S]*name="developmentMode"[\s\S]*value="auto" selected/);
  openForm('agent', 'dev');
  assert.match(await readDialog(), /value="files" selected/);
  assert.doesNotMatch(await readDialog(), /name="workspaceDevelopment"|name="agenticDevelopment"/);
  view.state.agents = [{ ...agents[0], workspaceDevelopment: true }];
  openForm('agent', 'dev');
  assert.match(await readDialog(), /value="workspace" selected/);
  view.state.agents = agents;
  openForm('goal-new');
  assert.match(await readDialog(), /value="draft" selected/);
  openForm('edit-project');
  assert.match(await readDialog(), /name="objectiveMode"/);
});

test('the takeover checkbox follows the repo chosen in the issue form', async () => {
  reset();
  const autonomy = { mode: 'draft', paused: false, label: 'ready', repos: ['api'] };
  view.project = { ...project, autonomy };
  view.state.repos.push({ id: 'api', project: 'p', name: 'acme/api', path: '/tmp/api' });
  view.state.inbox[0] = { ...view.state.inbox[0], status: 'accepted', text: 'Texte' };
  openForm('issue', 'i1');
  // The first repo is not covered; the second one is.
  assert.match(await readDialog(), /id="takeover-field"><p class="note">Prise en charge automatique indisponible/);
  assert.doesNotMatch(await readDialog(), /name="takeover"/);
  assert.match(await renderNodes(takeoverField(autonomy, 'api')), /name="takeover" type="checkbox" checked> .*« ready »/);
  assert.match(await renderNodes(takeoverField(autonomy, 'web')), /indisponible/);
  assert.match(await renderNodes(takeoverField({ ...autonomy, mode: 'manual' }, 'api')), /indisponible/);
  assert.match(await renderNodes(takeoverField({ ...autonomy, paused: true }, 'api')), /indisponible/);
  assert.match(await renderNodes(takeoverField({ ...autonomy, label: ' ' }, 'api')), /indisponible/);
  assert.match(await renderNodes(takeoverField({ ...autonomy, label: 'Atelier-Proposal' }, 'api')), /indisponible/);
  assert.match(await renderNodes(takeoverField(undefined, 'api')), /indisponible/);
  view.project = project;
});

test('an issue form resumed from a saved URL hides the takeover checkbox whatever its state', async () => {
  reset();
  view.project = { ...project, autonomy: { mode: 'draft', paused: false, label: 'ready', repos: ['api'] } };
  view.state.repos.push({ id: 'api', project: 'p', name: 'acme/api', path: '/tmp/api' });
  for (const state of ['labelFailed', 'failed']) {
    view.state.inbox[0] = { ...view.state.inbox[0], status: 'accepted', text: 'Texte',
      issue: { repo: 'api', title: 'T', text: 'Texte', state, url: 'https://github.com/acme/api/issues/3', label: 'ready' } };
    openForm('issue', 'i1');
    assert.doesNotMatch(await readDialog(), /name="takeover"/);
    assert.match(await readDialog(), /seule l’application du label « ready »/);
    assert.match(await readDialog(), /Appliquer le label/);
  }
  view.project = project;
});

test('a recent Google connection warns of the 7-day cut of apps left in Testing', async () => {
  reset();
  const connected = new Date(Date.now() - 86_400_000).toISOString();
  view.project = { id: 'a', type: 'assistant', name: 'Mon assistant', google: { configured: true, redirectUri: 'http://127.0.0.1:4317/oauth/google/callback' },
    accounts: [{ id: 'g', email: 'moi@exemple.fr', connected }], mails: [] };
  const page = await renderPage('accounts');
  assert.match(page, /Vérifier la configuration/);
  assert.match(page, /Google coupera l’accès de moi@exemple\.fr vers le/);
  assert.match(page, /data-action="copy-text" data-text="http:\/\/127\.0\.0\.1:4317\/oauth\/google\/callback"/);
  view.project.accounts[0].connected = new Date(Date.now() - 8 * 86_400_000).toISOString();
  assert.doesNotMatch(await renderPage('accounts'), /Google coupera/);
});

test('draft cards render the text and both local visual formats', async () => {
  reset();
  view.project = { ...project, modules:['communication'] };
  view.page = 'communication';
  view.state.posts = [{ id:'post',project:'p',format:'post',title:'Un test',text:'Corps du brouillon',status:'review' }];
  assert.match(await renderPage(), /data-slides-art/);
  assert.match(await renderPage(),/Corps du brouillon[\s\S]*post-image[\s\S]*post-slides/);
  Object.assign(view.state.posts[0], { deck: { slides: [] }, deckText: 'Ancien texte' });
  assert.match(await renderPage(), /post-carousel[\s\S]*Le texte a changé[\s\S]*Refaire les slides/);
});

test('Communication offers video without a model, filters writers and lets a user edit a variant', async () => {
  reset();
  const video = { id: 'v', theme: 'trace', title: 'Une <page>', voice: 'paul', date: new Date().toISOString(), status: 'ready',
    music: false, scenes: [{ title: 'Titre', text: 'Contenu </textarea>', style: 'page' }] };
  view.project = { ...project, modules: ['communication'], videos: [video] };
  const { videoThemes, videoAnimations } = await import('../../dist/packages/communication/video/style.js');
  view.state.videoEngine = { ready: true, themes: videoThemes, animations: videoAnimations, voices: { estelle: 'Estelle', paul: 'Paul' }, progress: {} };
  view.state.posts = [{ id: 'd', project: 'p', status: 'review', title: 'Avec ou sans agent', text: 'Mon texte' }];
  view.state.agents = [{ ...agents[0], capabilities: [] }, { ...agents[1], capabilities: ['posts'] }];
  const page = await renderPage('communication');
  assert.match(page, /data-action="post-video" data-id="d"/);
  assert.match(page, /Une &lt;page&gt;/);
  assert.match(page, /format=srt/);
  openForm('post-video', 'd');
  assert.match(await readDialog(), /sans modèle/);
  assert.match(await readDialog(), /Sam · Claude Code/);
  assert.doesNotMatch(await readDialog(), /Camille|Texte de départ/);
  assert.match(await readDialog(), /name="motionMode"/);
  assert.match(await readDialog(), /value="advanced"/);
  video.motionMode = 'advanced';
  video.scenes.push({ title: 'Suite', text: 'Contenu', motion: { layers: [{ type: 'tag', label: '"><script>' }] } });
  openForm('video-edit', 'v');
  assert.equal(view.activeForm.motionMode, 'advanced');
  assert.match(await readDialog(), /value="motion" selected/);
  assert.match(await readDialog(), /data-motion=/);
  assert.doesNotMatch(await readDialog(), /<script>/);
  assert.equal(view.activeForm.action, 'videoRender');
  assert.match(await readDialog(), /value="trace" selected/);
  assert.match(await readDialog(), /value="parcel"/);
  assert.match(await readDialog(), /value="paul" selected/);
  assert.match(await readDialog(), /value="page" selected/);
  assert.match(await readDialog(), /Contenu &lt;\/textarea&gt;/);
  assert.doesNotMatch(await readDialog(), /name="music" checked/);
});

test('an objective and a mission put the decision first and say who is working', async () => {
  reset();
  const goal = { id: 'goal', project: 'p', agent: agents[0].id, title: 'Objectif', instructions: 'Brief', status: 'done', objective: { plan: 'Le plan', developer: agents[0].id, reviewer: agents[1].id } };
  view.state.runs = [goal];
  assert.match(await renderDetail({ objective: objectivePage(goal) }), /goal-launch[\s\S]*Le plan[\s\S]*Demande/);
  // A question needs an answer: the plan cannot be launched as it is.
  goal.objective.question = 'Laquelle ?';
  assert.doesNotMatch(await renderDetail({ objective: objectivePage(goal) }), /goal-launch/);
  assert.match(await renderDetail({ objective: objectivePage(goal) }), /Répondre et lancer/);
  goal.status = 'running';
  delete goal.objective.plan;
  assert.match(await renderDetail({ objective: objectivePage(goal) }), /lit le dépôt et prépare le plan/);
  const mission = { id: 'm', project: 'p', kind: 'code', title: 'Mission', status: 'ready', unverified: true, attempt: 1, candidate: 'c', repos: ['r'], developer: agents[0].id, reviewer: agents[1].id,
    events: [{ date: '2026-12-01T10:00:00Z', label: 'Mise en file' }, { date: '2026-12-01T10:01:00Z', label: 'Prêt à valider' }],
    patches: [{ id: 'r', name: 'app', sha: 'a'.repeat(40), branch: 'main', diff: '--- a/x\n+++ b/x\n@@ -1 +1 @@\n-<b>\n+ok' }] };
  const page = await renderDetail({ mission: taskDetail(mission) });
  assert.match(page, /Intégrer dans le dépôt[\s\S]*Configurer les tests[\s\S]*Modifications · app · branche visée main · \+1 −1/);
  assert.match(page, /<span class="removed">-&lt;b&gt;<\/span>/);
  assert.ok(page.includes('/api/patch?task=m&amp;repo=r&amp;sha=' + mission.patches[0].sha));
  delete mission.patches[0].sha;
  const incomplete = await renderDetail({ mission: taskDetail(mission) });
  assert.doesNotMatch(incomplete, /Télécharger le patch|sha=undefined/);
  assert.match(incomplete, /Modifications · app/);
  mission.patches[0].origin = 'acme/app';
  assert.match(await renderDetail({ mission: taskDetail(mission) }), /Préparer la publication/);
});

test('home drafts restore intent and escaped text only in their own workspace', async () => {
  reset();
  view.page = 'overview';
  view.state.onboardingVersion = 1;
  view.askDrafts.set('p', { text: '</textarea> & suite', intent: 'question' });
  try {
    assert.match(await renderPage('overview'), /&lt;\/textarea&gt; &amp; suite<\/textarea>/);
    assert.match(await renderPage('overview'), /value="question" selected/);
    view.project = { ...other, modules: ['communication'] };
    view.state.agents = [{ ...agents[0], project: 'o' }];
    assert.match(await renderPage('overview'), /Prépare un post/);
    assert.doesNotMatch(await renderPage('overview'), /&amp; suite|Type de demande/);
  } finally { view.askDrafts.clear(); }
});

test('list search ignores accents, case, spacing and word order', async () => {
  const { listMatcher } = await import('../../dist/apps/web/src/ui.js');
  const matches = listMatcher('  SAM   memoire #15 ');
  assert.ok(matches('#15 · Mémoire du projet · Sam'));
  assert.ok(!matches('#15 · Mémoire du projet · Alex'));
  assert.ok(listMatcher('  ')('Travaux'));
});

test('search survives a return to the list and stays scoped to its page', async () => {
  reset();
  view.page = 'work';
  view.searches.set('work', 'test "cache"');
  try {
    assert.match(await renderPage(), /id="list-search".*value="test &quot;cache&quot;"/);
    view.page = 'activity';
    assert.doesNotMatch(await renderPage(), /&quot;cache&quot;/);
  } finally { view.searches.clear(); }
});

test('the Vue discussion orders replies, escapes the title and prevents duplicate messages while busy', async () => {
  reset();
  const first = { id: 'thread', title: '<Planning>', project: 'p', agent: 'dev', status: 'done',
    instructions: 'Première demande', discussion: { id: 'thread', reply: 'Première réponse' } };
  view.state.runs = [{ ...first, id: 'next', instructions: 'Suite', status: 'running', discussion: { id: 'thread' } }, first];
  const html = await renderPage('discussions', 'discussion/p/thread');
  assert.match(html, /&lt;Planning&gt;/);
  assert.match(html, /Première demande[\s\S]*Première réponse[\s\S]*Suite[\s\S]*Réponse en cours/);
  assert.match(html, /id="discussion-form"[\s\S]*disabled/);
  assert.doesNotMatch(html, /data-action="discussion-remove"/);
});

test('the Vue workflow hides immediate execution while paused and escapes branch names', async () => {
  reset();
  view.project = { ...project, autonomy: { mode: 'draft', paused: true, developers: ['dev'], reviewer: 'tl', branches: { web: '<main>' } } };
  const page = await renderPage('workflow');
  assert.match(page, /Camille → Sam/);
  assert.match(page, /&lt;main&gt;/);
  assert.match(page, /data-action="workflow-pause"/);
  assert.doesNotMatch(page, /data-action="workflow-now"/);
  view.project.autonomy.paused = false;
  assert.match(await renderPage('workflow'), /data-action="workflow-now"/);
});

test('dynamic Vue fields keep labels, selected values and user text separate from markup', async () => {
  const { field, area, select } = await import('../../dist/apps/web/src/controls.js');
  const { glyph } = await import('../../dist/apps/web/src/glyph.js');
  const hostile = '"><img src=x onerror=alert(1)>';
  const html = await renderNodes([
    field('name', 'Titre', hostile, { required: false }),
    area('plan', 'Plan', '</textarea>' + hostile, '', 6000, 14),
    select('mode', 'Mode', [[0, 'Non'], [1, hostile]], '1'),
    glyph('check'), glyph('__proto__'),
  ]);
  assert.match(html, /<label>Titre<input name="name"/);
  assert.match(html, /rows="14"/);
  assert.match(html, /&lt;\/textarea&gt;/);
  assert.match(html, /<option value="1" selected>/);
  assert.match(html, /<svg [^>]+><path/);
  assert.doesNotMatch(html, /<img|\[object Object\]|<input[^>]* required/);
});

test('memory panels and task rows render Vue nodes without HTML interpolation', async () => {
  reset();
  const { memoryPanel } = await import('../../dist/apps/web/src/ui.js');
  const { taskRows } = await import('../../dist/apps/web/src/missions.js');
  const html = await renderNodes([
    memoryPanel({ lessons: [{ text: '<em>Leçon</em>', matched: true }], remarks: [{ text: 'Dates en UTC', matched: true,
      because: { relation: 'review', path: 'src/<b>.ts', mission: { id: 'm/1', title: 'Facturation', project: 'p' } } }], journal: [{ title: 'Journal' }] }),
    taskRows(view.state.tasks, true),
  ]);
  assert.match(html, /3 éléments/);
  assert.match(html, /demandé en revue sur <code>src\/&lt;b&gt;\.ts<\/code>/);
  assert.match(html, /href="#mission\/p\/m%2F1"/);
  assert.match(html, /&lt;em&gt;Leçon&lt;\/em&gt;/);
  assert.match(html, /class="rows"/);
  assert.match(html, /Corriger le cache/);
  assert.doesNotMatch(html, /\[object Object\]|<em>Leçon/);
});
