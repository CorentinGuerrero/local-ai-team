import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { openAssistantStore } from '../assistant-store.mjs';
import { capabilityMethods } from '../sandbox.mjs';

const hour = 3_600_000;
const ago = ms => new Date(Date.now() - ms).toISOString();
// Simulated mailbox of moi@exemple.fr.
const mailbox = [
  { id: 'm0', threadId: 't0', from: 'Ana Lima <ana@client.fr>', to: 'moi@exemple.fr', subject: 'Ancien chantier', body: 'Merci pour la livraison.', date: ago(240 * hour) },
  { id: 'm1', threadId: 't1', from: 'Ana Lima <ana@client.fr>', to: 'moi@exemple.fr', subject: 'Devis site', body: 'Peux-tu m’envoyer le devis avant vendredi ?', date: ago(hour / 2), unread: true },
  { id: 'm2', threadId: 't2', from: 'newsletter@news.fr', to: 'moi@exemple.fr', subject: 'Lettre hebdo', body: 'Les nouvelles de la semaine.', date: ago(hour / 3) },
  { id: 'm3', threadId: 't3', from: 'moi@exemple.fr', to: 'Paul <paul@partenaire.fr>', subject: 'Proposition de partenariat', body: 'Qu’en penses-tu ?', date: ago(120 * hour) },
  { id: 'm4', threadId: 't4', from: 'alertes@banque.fr', to: 'moi@exemple.fr', subject: 'Relevé de compte', body: 'Solde : 1 234 €', date: ago(hour / 4) },
];
const gmailMessage = (message, full) => ({ id: message.id, threadId: message.threadId, internalDate: String(Date.parse(message.date)), snippet: message.body.slice(0, 40),
  labelIds: message.unread ? ['INBOX', 'UNREAD'] : ['INBOX'],
  payload: { mimeType: 'multipart/alternative', headers: [['From', message.from], ['To', message.to], ['Subject', message.subject], ['Message-ID', '<' + message.id + '@mail>']]
    .map(([name, value]) => ({ name, value })), parts: full ? [{ mimeType: 'text/plain', body: { data: Buffer.from(message.body).toString('base64url') } }] : [] } });

test('the personal assistant connects Google, triages mail into drafts, follows up and keeps a validated contact graph', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-assistant-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const google = { tokens: [], revoked: [], drafts: [], calls: [], created: [], refuseEvents: false };
  const contexts = [];
  t.mock.method(globalThis, 'fetch', async (input, options = {}) => {
    const url = new URL(String(input));
    google.calls.push(options.method + ' ' + url.origin + url.pathname);
    if (url.href === 'https://oauth2.googleapis.com/token') {
      const params = new URLSearchParams(options.body);
      google.tokens.push(Object.fromEntries(params));
      if (params.get('grant_type') === 'authorization_code' && params.get('code') !== 'code-ok') return Response.json({ error: 'invalid_grant' }, { status: 400 });
      return Response.json({ access_token: 'access-' + google.tokens.length, expires_in: 3600, refresh_token: 'refresh-secret-123',
        scope: 'https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/calendar.events' });
    }
    if (url.href === 'https://oauth2.googleapis.com/revoke') {
      google.revoked.push(new URLSearchParams(options.body).get('token'));
      return new Response('{}');
    }
    if (url.hostname === 'gmail.googleapis.com') {
      assert.match(options.headers.Authorization, /^Bearer access-/);
      const path = url.pathname.replace('/gmail/v1/users/me', '');
      if (path === '/profile') return Response.json({ emailAddress: 'moi@exemple.fr' });
      if (path === '/messages') return Response.json({ messages: mailbox.map(({ id, threadId }) => ({ id, threadId })) });
      if (path.startsWith('/messages/')) return Response.json(gmailMessage(mailbox.find(item => item.id === decodeURIComponent(path.slice(10))), url.searchParams.get('format') === 'full'));
      if (path.startsWith('/threads/')) return Response.json({ messages: mailbox.filter(item => item.threadId === path.slice(9)).map(item => gmailMessage(item, true)) });
      if (path === '/drafts' && options.method === 'POST') {
        const { message } = JSON.parse(options.body);
        google.drafts.push({ threadId: message.threadId, raw: Buffer.from(message.raw, 'base64url').toString('utf8') });
        return Response.json({ id: 'draft-' + google.drafts.length });
      }
      return Response.json({ error: { message: 'Route inconnue ' + path } }, { status: 404 });
    }
    if (url.hostname === 'www.googleapis.com' && url.pathname.endsWith('/events') && options.method === 'POST') {
      google.created.push({ query: url.search, body: JSON.parse(options.body) });
      if (google.refuseEvents) return Response.json({ error: { message: 'Insufficient Permission' } }, { status: 403 });
      return Response.json({ id: 'new-event', htmlLink: 'https://calendar.google.com/event?eid=new' });
    }
    if (url.hostname === 'www.googleapis.com' && url.pathname.endsWith('/events')) {
      if (google.calendarDisabled) return Response.json({ error: { message: 'Google Calendar API has not been used in project 123 before or it is disabled.' } }, { status: 403 });
      return Response.json({ items: [{ id: 'e1', summary: 'Point devis', start: { dateTime: new Date(Date.now() + 2 * hour).toISOString() },
        end: { dateTime: new Date(Date.now() + 3 * hour).toISOString() }, attendees: [{ email: 'ana@client.fr' }, { email: 'moi@exemple.fr' }] }] });
    }
    // Ollama: the script of the routine, then the final answer.
    const { prompt } = JSON.parse(options.body);
    if (prompt.startsWith('Code mode.')) {
      const { task } = JSON.parse(prompt.split('\n\n').at(-1));
      scriptTasks.push(task);
      const key = task.title === 'Discussion' && /Ajoute .* à l’agenda/.test(task.brief.split('\n\n')[0]) ? 'Discussion agenda' : task.title;
      return Response.json({ response: '```js\n' + scripts[key] + '\n```' });
    }
    contexts.push(JSON.parse(prompt.split('\n\n').at(-1)));
    prompts.push(prompt);
    return Response.json({ response: '## Synthèse\nUn mail à traiter, un brouillon prêt.' });
  });
  const prompts = [];
  const scriptTasks = [];
  const scripts = {
    // A discussion reads only: the functions that label, draft or propose are not offered.
    Discussion: `const found = await api.mail.search({ query: 'from:ana@client.fr' });
const refused = [];
for (const write of [() => api.mail.label(found[0].id, 'à lire'), () => api.mail.draftReply(found[0].id, 'Bonjour'), () => api.graph.proposeLink({ source: 'thread:t1', relation: 'project', target: 'x' })]) {
  try { await write(); } catch (error) { refused.push(error.message.split(' n’existe')[0]); }
}
return { subjects: found.map(mail => mail.subject), refused };`,
    // An event the person asks for explicitly in a discussion is created at once, without the inbox.
    'Discussion agenda': `return await api.calendar.createEvent({ title: 'Prévoyance santé', start: '2026-12-11T11:00:00+01:00', end: '2026-12-11T12:00:00+01:00' });`,
    'Tri des mails': `const mails = await api.mail.search({ query: 'in:inbox newer_than:1h' });
const handled = [];
for (const mail of mails) {
  const label = mail.subject === 'Devis site' ? 'à traiter' : mail.from.startsWith('newsletter') ? 'à lire' : 'sans action';
  await api.mail.label(mail.id, label);
  if (label !== 'à traiter') continue;
  const contact = await api.graph.contact(mail.from);
  await api.mail.draftReply(mail.id, 'Bonjour Ana, je t’envoie le devis demain.');
  handled.push({ subject: mail.subject, history: contact.threads.map(thread => thread.subject) });
}
return { handled, seen: mails.map(mail => mail.subject) };`,
    'Résumé du jour': `const events = await api.calendar.events();
const mails = await api.mail.search({ query: 'in:inbox newer_than:2d' });
return { agenda: events.map(event => event.title), important: mails.filter(mail => mail.label === 'à traiter').map(mail => mail.subject), followUps: await api.mail.followUps() };`,
    'Relances': `const due = await api.mail.followUps();
for (const item of due) await api.mail.draftReply(item.id, 'Je me permets de te relancer.');
return due.map(item => item.subject);`,
  };

  Object.assign(process.env, { LOCAL_AI_TEAM_DATA_DIR: dir, LOCAL_AI_TEAM_SANDBOX: 'quickjs' });
  delete process.env.LOCAL_AI_TEAM_GOOGLE_CLIENT_ID;
  const { server, capabilitiesFor } = await import('../server.mjs');
  const request = (url, payload) => new Promise(resolve => {
    const req = Object.assign(Readable.from(payload ? [JSON.stringify(payload)] : []), { method: payload ? 'POST' : 'GET', url,
      headers: { host: '127.0.0.1:4317', origin: 'http://127.0.0.1:4317', 'content-type': 'application/json' } });
    const res = { headers: {}, setHeader(name, value) { this.headers[name] = value; },
      writeHead(status, headers) { this.status = status; Object.assign(this.headers, headers); },
      end(body) { resolve({ status: this.status, headers: this.headers, body: body ? JSON.parse(body) : null }); } };
    server.emit('request', req, res);
  });
  const state = async () => (await request('/api/state')).body;
  const act = async (payload, expected = 200) => {
    const { status, body } = await request('/api/action', payload);
    assert.equal(status, expected, JSON.stringify(body));
    return body;
  };
  const project = (await state()).assistant.id;
  const action = (name, fields = {}, expected) => act({ action: name, project, ...fields }, expected);
  const site = (await act({ action: 'project', name: 'Projet historique', modules: ['communication'] })).id;

  // Without an account, the assistant explains how to connect and exposes no mail.
  let assistant = (await state()).assistant;
  assert.deepEqual(assistant.accounts, []);
  assert.equal(assistant.google.configured, false);
  assert.equal(assistant.google.redirectUri, 'http://127.0.0.1:4317/oauth/google/callback');
  await action('agent', { name: 'Témoin', role: 'Assistante', cli: 'ollama', model: 'fixture', codeMode: 'on' });
  const witness = (await state()).agents.find(item => item.name === 'Témoin').id;
  assert.equal(capabilitiesFor(project, witness).mail, undefined);
  assert.match((await action('googleConnect', {}, 400)).error, /Client ID/);
  // Without an account, the assistant is prepared alone; its routines wait for the connection.
  assert.deepEqual(await action('prepareAssistant', { cli: 'ollama', model: 'fixture' }), { routines: false });
  let prepared = await state();
  assert.equal(prepared.agents.filter(item => item.starter === 'assistant').length, 1);
  assert.equal(prepared.schedules.filter(item => item.project === project).length, 0);
  // The simplified form fixes the role and turns code mode on.
  await action('agent', { name: 'Simple', cli: 'ollama', model: 'fixture', instructions: 'Signe Corentin.' });
  prepared = await state();
  assert.deepEqual((({ role, codeMode }) => ({ role, codeMode }))(prepared.agents.find(item => item.name === 'Simple')), { role: 'Assistante personnelle', codeMode: true });
  await action('googleClient', { clientId: 'pas-un-client', clientSecret: 'x' }, 400);
  await action('googleClient', { clientId: '123-abc.apps.googleusercontent.com', clientSecret: 'client-secret-456' });
  await act({ action: 'googleClient', project: site, clientId: '123-abc.apps.googleusercontent.com', clientSecret: 'x' }, 400);

  // OAuth with PKCE: the state is single-use, the code is exchanged with its verifier.
  const { url } = await action('googleConnect');
  const consent = new URL(url);
  assert.equal(consent.origin + consent.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(consent.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(consent.searchParams.get('scope'), 'https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/calendar.events');
  const forged = await request('/oauth/google/callback?state=forged&code=code-ok');
  assert.equal(forged.status, 302);
  assert.match((await state()).assistant.connection.error, /inconnue ou expirée/);
  const callback = await request('/oauth/google/callback?state=' + consent.searchParams.get('state') + '&code=code-ok');
  assert.equal(callback.headers.Location, '/#assistant/accounts');
  const exchange = google.tokens.find(item => item.grant_type === 'authorization_code');
  assert.equal(exchange.client_secret, 'client-secret-456');
  assert.ok(exchange.code_verifier.length >= 43);
  assert.equal((await request('/oauth/google/callback?state=' + consent.searchParams.get('state') + '&code=code-ok')).status, 302);
  assistant = (await state()).assistant;
  assert.match(assistant.connection.error, /inconnue ou expirée/);
  assert.deepEqual(assistant.accounts.map(item => item.email), ['moi@exemple.fr']);
  // The setup check calls Gmail and Google Agenda, and names the API left disabled in Google Cloud.
  const check = async () => Object.fromEntries((await action('googleCheck')).checks.map(item => [item.label, item]));
  assert.ok(Object.values(await check()).every(item => item.ok));
  google.calendarDisabled = true;
  const disabled = await check();
  assert.equal(disabled.Gmail.ok, true);
  assert.equal(disabled['Google Agenda'].ok, false);
  assert.match(disabled['Google Agenda'].detail, /Active Google Calendar API dans Google Cloud Console/);
  google.calendarDisabled = false;

  // The refresh token and the client secret are encrypted at rest and never reach the state or the agents.
  const database = await readFile(join(dir, 'assistant.sqlite'));
  assert.ok(!database.includes('refresh-secret-123') && !database.includes('client-secret-456'));
  const snapshot = JSON.stringify(await state());
  assert.ok(!snapshot.includes('refresh-secret-123') && !snapshot.includes('client-secret-456') && !snapshot.includes('access-'));
  const capabilities = capabilitiesFor(project, witness);
  const methods = capabilityMethods(capabilities);
  assert.ok(methods.includes('mail.draftReply') && methods.includes('calendar.events') && methods.includes('graph.contact'));
  assert.ok(!methods.some(method => /send|delete|trash|modify/i.test(method)), methods.join(', '));

  // Confidential mail is left out of what agents read.
  await action('assistantPrivacy', { addresses: '', domains: 'banque.fr' });

  // The starting routines: one agent in code mode, triage every hour, summary and follow-ups each morning.
  assert.deepEqual(await action('prepareAssistant', { cli: 'ollama', model: 'fixture' }), { routines: true });
  let current = await state();
  assert.equal(current.agents.filter(item => item.starter === 'assistant').length, 1);
  const iris = current.agents.find(item => item.project === project && item.starter === 'assistant');
  assert.equal(iris.codeMode, true);
  const routines = Object.fromEntries(current.schedules.filter(item => item.project === project).map(item => [item.title, item]));
  assert.equal(routines['Tri des mails'].day, 'hourly');
  assert.equal(routines['Résumé du jour'].time, '08:00');
  for (const routine of Object.values(routines)) await action('schedule', { id: routine.id, title: routine.title, agent: iris.id, day: routine.day, time: routine.time ?? '',
    instructions: routine.instructions, active: 'off', proposalMode: 'off', module: 'assistant' });
  async function runRoutine(title) {
    const { id } = await action('scheduleNow', { id: routines[title].id });
    for (let attempt = 0; attempt < 200; attempt++) {
      const run = (await state()).runs.find(item => item.id === id);
      assert.notEqual(run?.status, 'failed', run?.error);
      if (run?.status === 'done') return run;
      await delay(25);
    }
    assert.fail(title + ' ne se termine pas.');
  }

  const triage = await runRoutine('Tri des mails');
  assert.equal(triage.script.backend, 'quickjs');
  const gathered = JSON.parse(contexts.at(-1).scriptResult);
  assert.deepEqual(gathered.seen.sort(), ['Ancien chantier', 'Devis site', 'Lettre hebdo', 'Proposition de partenariat']);
  // The reply context carries the exchanges with the sender, not the rest of the mailbox.
  assert.deepEqual(gathered.handled, [{ subject: 'Devis site', history: ['Devis site', 'Ancien chantier'] }]);
  assert.equal(google.drafts.length, 1);
  assert.equal(google.drafts[0].threadId, 't1');
  assert.match(google.drafts[0].raw, /^To: ana@client\.fr\r\nSubject: Re: Devis site\r\nIn-Reply-To: <m1@mail>/);
  assert.ok(!google.calls.some(call => /\/send|\/messages\/[^/]+\/(modify|trash)|DELETE/.test(call)), google.calls.join('\n'));
  current = await state();
  assert.ok(current.inbox.some(item => item.run === triage.id && item.status === 'pending'));
  const mails = Object.fromEntries(current.assistant.mails.map(mail => [mail.subject, mail]));
  assert.equal(mails['Devis site'].label, 'à traiter');
  assert.equal(mails['Lettre hebdo'].label, 'à lire');
  assert.equal(mails['Relevé de compte'].confidential, true);
  assert.equal(mails['Relevé de compte'].label, null);
  await assert.rejects(capabilities.mail.read('m4'), /confidentiel/);
  assert.ok(current.journal.some(entry => entry.project === project && entry.title === 'Brouillon de réponse préparé dans Gmail'));

  // Follow-ups: a message I sent, marked as waiting, with its delay passed and no answer.
  await action('mailMark', { message: 'm3', waitDays: 3 });
  assert.deepEqual(await capabilities.mail.followUps(), []);
  const local = openAssistantStore(dir);
  local.setWaiting('m3', ago(96 * hour), ago(hour));
  local.close();
  const summary = await runRoutine('Résumé du jour');
  assert.ok(summary);
  const daily = JSON.parse(contexts.at(-1).scriptResult);
  assert.deepEqual(daily.agenda, ['Point devis']);
  assert.deepEqual(daily.important, ['Devis site']);
  assert.deepEqual(daily.followUps.map(item => [item.subject, item.days]), [['Proposition de partenariat', 4]]);
  await runRoutine('Relances');
  assert.equal(google.drafts.length, 2);
  assert.equal(google.drafts[1].threadId, 't3');
  assert.match(google.drafts[1].raw, /^To: paul@partenaire\.fr\r\nSubject: Re: Proposition de partenariat/);

  // Graph: structured links from headers and calendar; links proposed by an agent wait for validation.
  const ana = capabilities.graph.contact('Ana@Client.fr');
  assert.equal(ana.organization, 'client.fr');
  assert.equal(ana.name, 'Ana Lima');
  assert.deepEqual(ana.threads.map(thread => thread.subject), ['Devis site', 'Ancien chantier']);
  assert.deepEqual(ana.events.map(event => event.title), ['Point devis']);
  assert.deepEqual(ana.projects, []);
  assert.deepEqual(capabilities.graph.contact('alertes@banque.fr'), { email: 'alertes@banque.fr', confidential: true });
  assert.ok(capabilities.graph.neighbors('organization:client.fr').some(item => item.id === 'person:ana@client.fr'));
  assert.throws(() => capabilities.graph.proposeLink({ source: 'thread:t1', relation: 'send', target: 'project:' + site }), /Relation inconnue/);
  const proposal = capabilities.graph.proposeLink({ source: 'thread:t1', relation: 'project', target: 'project:' + site, reason: 'Le devis concerne le site.' });
  assert.deepEqual(capabilities.graph.contact('ana@client.fr').projects, []);
  const pending = (await state()).inbox.find(item => item.id === proposal.id);
  assert.equal(pending.kind, 'graph.link');
  assert.equal(pending.module, 'assistant');
  await action('decision', { id: proposal.id, status: 'accepted' });
  assert.deepEqual(capabilitiesFor(project, witness).graph.contact('ana@client.fr').projects, [{ id: site, name: 'Projet historique' }]);
  assert.deepEqual(capabilities.graph.proposeLink({ source: 'thread:t1', relation: 'project', target: 'project:' + site }), { id: null, existing: true });

  // Calendar events proposed by an agent become an inbox item with a creation link, nothing is written.
  const event = capabilities.calendar.proposeEvent({ title: 'Signature', start: '2026-12-10T10:00:00Z', end: '2026-12-10T11:00:00Z', attendees: ['ana@client.fr'] });
  assert.match((await state()).inbox.find(item => item.id === event.id).text, /calendar\.google\.com\/calendar\/render\?action=TEMPLATE/);
  assert.equal(google.created.length, 0);
  assert.throws(() => capabilities.calendar.proposeEvent({ title: 'Inversé', start: '2026-12-10T11:00:00Z', end: '2026-12-10T10:00:00Z' }), /début et une fin valides/);
  await action('decision', { id: event.id, status: 'accepted' });
  for (let attempt = 0; attempt < 100 && !google.created.length; attempt++) await delay(10);
  assert.equal(google.created.length, 1);
  assert.equal(google.created[0].query, '?sendUpdates=all');
  assert.deepEqual(google.created[0].body, { summary: 'Signature', description: '', start: { dateTime: '2026-12-10T10:00:00.000Z' },
    end: { dateTime: '2026-12-10T11:00:00.000Z' }, attendees: [{ email: 'ana@client.fr' }] });
  // Dismissed, or refused by Google (scope not granted yet): nothing is created, the link stays available.
  const dismissed = capabilities.calendar.proposeEvent({ title: 'Écarté', start: '2026-12-11T10:00:00Z', end: '2026-12-11T11:00:00Z' });
  await action('decision', { id: dismissed.id, status: 'dismissed' });
  google.refuseEvents = true;
  const refused = capabilities.calendar.proposeEvent({ title: 'Refusé', start: '2026-12-12T10:00:00Z', end: '2026-12-12T11:00:00Z' });
  await action('decision', { id: refused.id, status: 'accepted' });
  for (let attempt = 0; attempt < 100 && google.created.length < 2; attempt++) await delay(10);
  assert.equal(google.created.length, 2);
  assert.equal(google.created[1].query, '?sendUpdates=none');
  let refusedState = await state();
  for (let attempt = 0; attempt < 100 && !refusedState.journal.some(entry => entry.title === 'Événement non créé dans Google Agenda'); attempt++) {
    await delay(10);
    refusedState = await state();
  }
  assert.match(refusedState.inbox.find(item => item.id === refused.id).text, /calendar\.google\.com\/calendar\/render/);
  assert.ok(refusedState.journal.some(entry => entry.title === 'Événement non créé dans Google Agenda' && /Refusé/.test(entry.detail) && /Insufficient Permission/.test(entry.detail)));
  assert.ok(!refusedState.journal.some(entry => entry.title === 'Événement non créé dans Google Agenda' && /Signature/.test(entry.detail)));
  const { free, busy } = await capabilities.calendar.availability({ from: new Date().toISOString(), to: new Date(Date.now() + 6 * hour).toISOString() });
  assert.equal(busy.length, 1);
  assert.equal(free.length, 2);

  // A discussion reads the mail through a script before answering, on a read-only API, and shows the script.
  async function discuss(agent, message, thread) {
    const { id } = await action('discussionSend', { agent, message, ...(thread ? { id: thread } : {}) });
    for (let attempt = 0; attempt < 200; attempt++) {
      const run = (await state()).runs.find(item => item.id === id);
      assert.notEqual(run?.status, 'failed', run?.error);
      if (run?.status === 'done') return run;
      await delay(25);
    }
    assert.fail('La discussion ne répond pas.');
  }
  const draftsBefore = google.drafts.length;
  const turn = await discuss(iris.id, 'Où en est le devis avec Ana ?');
  assert.ok(turn.discussion.reply);
  assert.equal(turn.script.backend, 'quickjs');
  assert.match(turn.script.code, /from:ana@client\.fr/);
  const read = JSON.parse(contexts.at(-1).scriptResult);
  assert.deepEqual(read.refused, ['api.mail.label', 'api.mail.draftReply', 'api.graph.proposeLink']);
  assert.ok(read.subjects.includes('Devis site'));
  // Confidential mail stays out, and nothing is drafted.
  assert.ok(!read.subjects.includes('Relevé de compte'), read.subjects.join(', '));
  assert.equal(google.drafts.length, draftsBefore);
  assert.match(prompts.at(-1), /ton script a lu les mails/);
  assert.doesNotMatch(prompts.at(-1), /code mode est désactivé/);
  // A follow-up message reads again, with the start of the thread in the script task.
  const next = await discuss(iris.id, 'Et le chantier précédent ?', turn.discussion.id);
  assert.equal(next.discussion.id, turn.discussion.id);
  assert.match(scriptTasks.at(-1).brief, /dernier message de la personne : Et le chantier précédent \?[\s\S]*Personne : Où en est le devis avec Ana \?/);

  // Asked explicitly, the event is written to Google Calendar at once, with no inbox item; missions never get this function.
  const inboxBefore = (await state()).inbox.length;
  google.refuseEvents = false;
  const createdBefore = google.created.length;
  await discuss(iris.id, 'Ajoute la réunion prévoyance santé à l’agenda demain à 11h.');
  assert.equal(google.created.length, createdBefore + 1);
  assert.deepEqual(google.created.at(-1).body, { summary: 'Prévoyance santé', description: '', start: { dateTime: '2026-12-11T10:00:00.000Z' },
    end: { dateTime: '2026-12-11T11:00:00.000Z' }, attendees: [] });
  assert.equal(JSON.parse(contexts.at(-1).scriptResult).link, 'https://calendar.google.com/event?eid=new');
  assert.equal((await state()).inbox.length, inboxBefore);
  assert.ok((await state()).journal.some(entry => entry.title === 'Événement créé dans Google Agenda' && /Prévoyance santé/.test(entry.detail)));
  assert.match(prompts.at(-1), /créer directement un événement dans Google Agenda/);
  assert.equal(capabilitiesFor(project, iris.id).calendar.createEvent, undefined);

  // Disconnecting revokes the token and removes the account.
  const accountId = (await state()).assistant.accounts[0].id;
  assert.deepEqual(await action('googleDisconnect', { account: accountId }), { ok: true, revoked: true });
  assert.deepEqual(google.revoked, ['refresh-secret-123']);
  assert.deepEqual((await state()).assistant.accounts, []);
  assert.equal(capabilitiesFor(project, witness).mail, undefined);
});

test('the Accounts and Mails pages guide the person before and after the connection', async t => {
  t.after(() => { delete globalThis.document; });
  globalThis.document = { getElementById: () => ({}) };
  const { view } = await import('../public/ui.js');
  view.state = { projects: [{ id: 'p', name: 'Site' }], runs: [], inbox: [], agents: [], schedules: [], tasks: [], journal: [], lessons: [] };
  view.project = { id: 'a', type: 'assistant', name: 'Mon assistant', google: { configured: false, redirectUri: 'http://127.0.0.1:4317/oauth/google/callback' }, accounts: [], mails: [] };
  const { accountsPage, mailsPage } = await import('../public/dashboard.js');
  assert.match(accountsPage(), /Renseigner le client[\s\S]*oauth\/google\/callback[\s\S]*7 jours/);
  assert.doesNotMatch(accountsPage(), /Connecter Google/);
  assert.match(mailsPage(), /Aucun compte connecté[\s\S]*#assistant\/accounts/);
  view.project = { ...view.project, google: { configured: true, redirectUri: 'x' }, accounts: [{ id: 'g', email: 'moi@exemple.fr', connected: '2026-12-01T10:00:00Z' }],
    mails: [{ id: 'm1', subject: '<Devis>', from: 'ana@client.fr', date: '2026-12-01T10:00:00Z', label: 'à traiter', waitingUntil: null, confidential: false }] };
  assert.match(accountsPage(), /Changer de compte[\s\S]*moi@exemple\.fr[\s\S]*Activer les routines/);
  assert.match(mailsPage(), /&lt;Devis&gt;[\s\S]*à traiter[\s\S]*Attendre une réponse[\s\S]*Lier à un projet/);
});
