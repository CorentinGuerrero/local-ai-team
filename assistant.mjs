// Personal assistant: Google account connection, and the mail, calendar and graph capabilities that its
// agents reach in code mode. Reading is free; drafts are created in Gmail, where the person sends them.
// Calendar events and graph links proposed by agents wait for validation in the inbox, except an event the person
// asks for explicitly in a discussion, which is created right away.
import { randomBytes } from 'node:crypto';
import { normalizeAddress, openAssistantStore, organizationOf } from './assistant-store.mjs';
import { authorizationUrl, exchangeCode, googleClient, googleScopes, pkcePair, rawMessage, refreshAccess, revokeToken } from './google.mjs';

export const mailLabels = Object.freeze(['à traiter', 'à lire', 'sans action']);
export const linkRelations = Object.freeze({ project: 'concerne le projet', colleague: 'travaille avec', alias: 'même personne' });
const day = 86_400_000;
const clip = (text, max) => String(text || '').length > max ? String(text).slice(0, max) + '\n… tronqué.' : String(text || '');

/** @param {{ directory: string, env?: any, getState: () => any, now: () => string, redirectUri: string, journal: (entry: { title: string, detail?: string, attention?: boolean, path?: string }) => void }} options */
export function createAssistant({ directory, env = process.env, getState, now, redirectUri, journal }) {
  const store = openAssistantStore(directory, env);
  const pending = new Map();
  const access = new Map();
  let connection = null;

  function googleSettings() {
    const fromEnv = Boolean(env.LOCAL_AI_TEAM_GOOGLE_CLIENT_ID);
    const sealedSecret = store.setting('google.secret');
    return { fromEnv, clientId: fromEnv ? env.LOCAL_AI_TEAM_GOOGLE_CLIENT_ID : store.setting('google.client') || '',
      clientSecret: fromEnv ? env.LOCAL_AI_TEAM_GOOGLE_CLIENT_SECRET || '' : sealedSecret ? store.open(sealedSecret) : '' };
  }
  const account = () => store.accounts()[0];
  const assistantProject = () => getState().projects.find(project => project.type === 'assistant');
  function confidential(message) {
    const rules = assistantProject()?.confidential || {};
    const addresses = new Set((rules.addresses || []).map(normalizeAddress));
    const domains = new Set((rules.domains || []).map(domain => domain.toLowerCase()));
    return store.confidentialThread(message.threadId) || [message.from, ...(message.to || []), ...(message.cc || [])].some(address => {
      const email = normalizeAddress(address);
      return addresses.has(email) || domains.has(email.split('@')[1]);
    });
  }

  async function token(id) {
    const cached = access.get(id);
    if (cached && cached.expires > Date.now() + 60_000) return cached.token;
    const row = store.account(id);
    if (!row) throw new Error('Aucun compte Google connecté.');
    const { clientId, clientSecret } = googleSettings();
    try {
      const fresh = await refreshAccess({ clientId, clientSecret, refreshToken: store.open(row.token) });
      access.set(id, { token: fresh.access_token, expires: Date.now() + Number(fresh.expires_in || 3600) * 1000 });
      if (row.error) store.accountError(id, null);
      return fresh.access_token;
    } catch (error) {
      // The first failure tells the person at once: routines would otherwise fail in silence until they look.
      if (!row.error) journal({ title: 'Compte Google à reconnecter', detail: row.email + ' · ' + error.message, attention: true, path: 'assistant/accounts' });
      store.accountError(id, error.message);
      throw error;
    }
  }
  function provider() {
    const current = account();
    if (!current) throw new Error('Aucun compte Google connecté. Ouvre Mon assistant › Comptes pour en connecter un.');
    return { account: current, me: normalizeAddress(current.email), client: googleClient(() => token(current.id)) };
  }
  function ingest(current, me, messages) {
    const date = now();
    for (const message of messages) store.ingestMessage(current.id, message, me, date);
    return messages.filter(message => !confidential(message));
  }
  const summaryOf = message => {
    const saved = store.message(message.id);
    return { id: message.id, threadId: message.threadId, from: message.from, fromName: message.names?.[message.from] || '', to: message.to, cc: message.cc,
      subject: message.subject, date: message.date, snippet: message.snippet, unread: Boolean(message.unread), label: saved?.label || null,
      waitingUntil: saved?.waitingUntil || null };
  };

  async function followUps() {
    const { account: current, me, client } = provider();
    const due = [];
    for (const message of store.waitingMessages().filter(item => item.account === current.id && item.waitingUntil <= now())) {
      if (confidential(message)) continue;
      const thread = ingest(current, me, await client.thread(message.threadId));
      const answer = thread.find(item => item.date > message.date && normalizeAddress(item.from) !== me);
      if (answer) {
        store.setReplied(message.id, answer.date);
        continue;
      }
      due.push({ id: message.id, threadId: message.threadId, to: message.to, subject: message.subject, sentAt: message.date,
        waitingSince: message.waitingSince, days: Math.floor((Date.parse(now()) - Date.parse(message.waitingSince)) / day) });
    }
    return due;
  }

  function contact(address) {
    const email = normalizeAddress(address);
    if (!email) throw new Error('Adresse invalide.');
    const rules = assistantProject()?.confidential || {};
    if ((rules.addresses || []).map(normalizeAddress).includes(email) || (rules.domains || []).includes(email.split('@')[1])) return { email, confidential: true };
    const id = 'person:' + email;
    const person = store.entity(id);
    if (!person) return { email, known: false, threads: [], events: [], projects: [], aliases: [] };
    const aliases = store.neighbors(id, { limit: 20 }).filter(item => item.relation === 'alias' && item.kind === 'person').map(item => item.id);
    const around = [id, ...aliases].flatMap(entity => store.neighbors(entity, { limit: 200 }));
    const threads = [...new Set(around.filter(item => item.kind === 'thread').map(item => item.id.slice(7)))]
      .map(thread => store.threadMessages(thread)).filter(messages => messages.length && !messages.some(confidential))
      .map(messages => {
        const last = messages.at(-1);
        return { threadId: last.threadId, subject: messages[0].subject, date: last.date, lastFrom: last.from, messages: messages.length,
          recent: messages.slice(-3).map(({ id: message, from, date, snippet }) => ({ id: message, from, date, snippet })),
          waiting: messages.some(message => message.waitingUntil) };
      }).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 10);
    const projects = getState().projects;
    const linkedProjects = [id, ...aliases, ...threads.map(thread => 'thread:' + thread.threadId)]
      .flatMap(entity => store.neighbors(entity, { limit: 50 }).filter(item => item.kind === 'project' && item.origin !== 'pending'))
      .map(item => projects.find(project => 'project:' + project.id === item.id)).filter(Boolean);
    const organization = organizationOf(email);
    return { email, known: true, name: person.name, me: Boolean(person.data.me), organization: organization || null, aliases: aliases.map(alias => alias.slice(7)),
      threads, events: around.filter(item => item.kind === 'event').sort((a, b) => b.date.localeCompare(a.date)).slice(0, 10).map(({ name, date }) => ({ title: name, start: date })),
      projects: [...new Map(linkedProjects.map(project => [project.id, { id: project.id, name: project.name }])).values()] };
  }

  function entityFor(reference) {
    const value = String(reference || '').trim();
    if (value.startsWith('project:')) {
      const project = getState().projects.find(item => item.id === value.slice(8) && item.type !== 'assistant' && !item.sample);
      if (!project) throw new Error('Projet inconnu : ' + value + '.');
      return store.ensureEntity(value, 'project', project.name, now());
    }
    const id = value.includes('@') && !value.includes(':') ? 'person:' + normalizeAddress(value) : value;
    if (!store.entity(id)) throw new Error('Élément inconnu du graphe : ' + value + '.');
    return id;
  }

  return {
    store,
    redirectUri,
    summary() {
      const google = googleSettings();
      return { google: { configured: Boolean(google.clientId && google.clientSecret), clientId: google.clientId, fromEnv: google.fromEnv, redirectUri },
        accounts: store.accounts().map(({ id, provider: kind, email, connected, error }) => ({ id, provider: kind, email, connected, error })),
        mails: store.recentMessages(40).map(message => ({ ...message, confidential: confidential(message) })),
        labels: mailLabels, connection };
    },
    connectionResult(error) { connection = { date: now(), error }; },
    /**
     * Checks each step of the Google setup and says which one to fix: the client, the account, then a
     * real call to Gmail and to Google Agenda (an API left disabled in Google Cloud answers 403).
     * @returns {Promise<{ label: string, ok: boolean, detail: string }[]>}
     */
    async checkGoogle() {
      const google = googleSettings();
      const checks = [{ label: 'Client OAuth', ok: Boolean(google.clientId && google.clientSecret),
        detail: google.clientId && google.clientSecret ? google.clientId : 'Renseigne le Client ID et le secret.' }];
      const current = account();
      checks.push({ label: 'Compte connecté', ok: Boolean(current), detail: current ? current.email : 'Connecte ton compte Google.' });
      if (!checks.every(check => check.ok)) return checks;
      const client = googleClient(() => token(current.id));
      const disabled = (error, api) => /HTTP 403/.test(error.message) && /has not been used|disabled|SERVICE_DISABLED|accessNotConfigured/i.test(error.message)
        ? 'Active ' + api + ' dans Google Cloud Console (API et services › Bibliothèque), attends une minute, puis vérifie à nouveau.' : error.message;
      try {
        await token(current.id);
        checks.push({ label: 'Autorisation', ok: true, detail: 'Jeton valide.' });
      } catch (error) {
        checks.push({ label: 'Autorisation', ok: false, detail: error.message + ' Si l’application est en statut « Testing », publie-la depuis l’écran de consentement, puis reconnecte le compte.' });
        return checks;
      }
      for (const [label, api, probe] of /** @type {[string, string, () => Promise<unknown>][]} */ ([
        ['Gmail', 'Gmail API', () => client.profile()],
        ['Google Agenda', 'Google Calendar API', () => client.events(new Date().toISOString(), new Date(Date.now() + 86_400_000).toISOString(), 1)]])) {
        try {
          await probe();
          checks.push({ label, ok: true, detail: 'Accessible.' });
        } catch (error) {
          checks.push({ label, ok: false, detail: disabled(error, api) });
        }
      }
      return checks;
    },
    saveGoogleClient({ clientId, clientSecret }) {
      if (googleSettings().fromEnv) throw new Error('Le client Google est défini par les variables d’environnement.');
      const id = String(clientId || '').trim();
      if (!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(id)) throw new Error('Le Client ID se termine par .apps.googleusercontent.com.');
      store.setSetting('google.client', id);
      if (String(clientSecret || '').trim()) store.setSetting('google.secret', store.seal(String(clientSecret).trim()));
      else if (!store.setting('google.secret')) throw new Error('Renseigne le secret du client.');
    },
    startGoogle() {
      const { clientId, clientSecret } = googleSettings();
      if (!clientId || !clientSecret) throw new Error('Renseigne d’abord le Client ID et le secret de ton client OAuth Google.');
      if (!/^https?:\/\//.test(redirectUri)) throw new Error('Définis LOCAL_AI_TEAM_PUBLIC_URL : Google doit pouvoir revenir sur l’adresse publique du service.');
      for (const [key, value] of pending) if (value.expires < Date.now()) pending.delete(key);
      const state = randomBytes(24).toString('base64url');
      const { verifier, challenge } = pkcePair();
      pending.set(state, { verifier, expires: Date.now() + 10 * 60_000 });
      return authorizationUrl({ clientId, redirectUri, state, challenge });
    },
    /** Completes the OAuth return. The state, single-use and short-lived, ties it to a connection started here. */
    ownsState: state => pending.has(state),
    async completeGoogle(params) {
      const started = pending.get(params.get('state') || '');
      pending.delete(params.get('state') || '');
      if (!started || started.expires < Date.now()) throw new Error('Demande de connexion inconnue ou expirée. Relance la connexion depuis Comptes.');
      if (params.get('error')) throw new Error('Connexion refusée par Google : ' + params.get('error') + '.');
      const { clientId, clientSecret } = googleSettings();
      const granted = await exchangeCode({ clientId, clientSecret, redirectUri, code: params.get('code') || '', verifier: started.verifier });
      if (!granted.refresh_token) throw new Error('Google n’a pas renvoyé de jeton de rafraîchissement. Retire l’accès de Local AI Team dans ton compte Google, puis reconnecte-le.');
      const scopes = String(granted.scope || '').split(' ').filter(Boolean);
      const missing = googleScopes.filter(scope => !scopes.includes(scope));
      if (missing.length) {
        await revokeToken(granted.refresh_token).catch(() => {});
        throw new Error('Autorisations incomplètes : coche l’accès à Gmail et à Google Agenda.');
      }
      const profile = await googleClient(async () => granted.access_token).profile();
      const id = 'google:' + normalizeAddress(profile.emailAddress);
      for (const other of store.accounts()) if (other.id !== id) await this.disconnect(other.id).catch(() => {});
      store.saveAccount({ id, provider: 'google', email: profile.emailAddress, scopes, token: granted.refresh_token, connected: now() });
      access.set(id, { token: granted.access_token, expires: Date.now() + Number(granted.expires_in || 3600) * 1000 });
      journal({ title: 'Compte Google connecté', detail: profile.emailAddress });
      return profile.emailAddress;
    },
    async disconnect(id) {
      const row = store.account(id);
      if (!row) throw new Error('Compte introuvable.');
      let revoked = true;
      await revokeToken(store.open(row.token)).catch(() => { revoked = false; });
      access.delete(id);
      store.removeAccount(id);
      journal({ title: 'Compte Google déconnecté', detail: row.email + (revoked ? '' : ' · révocation à confirmer dans ton compte Google') });
      return revoked;
    },
    mark({ message, waitDays, confidential: secret, project }) {
      const saved = store.message(String(message || ''));
      if (!saved) throw new Error('Mail introuvable.');
      if (waitDays !== undefined) {
        const days = Number(waitDays);
        if (days === 0) store.setReplied(saved.id, null);
        else if (!Number.isInteger(days) || days < 1 || days > 60) throw new Error('Choisis un délai de relance entre 1 et 60 jours.');
        else store.setWaiting(saved.id, now(), new Date(Date.parse(now()) + days * day).toISOString());
      }
      if (secret !== undefined) store.setConfidential(saved.threadId, secret === true || secret === 'on');
      if (project) store.link('thread:' + saved.threadId, 'project', entityFor('project:' + project), now(), 'person');
    },
    /** Applies an accepted proposal whose effect stays local to the assistant. */
    applyProposal(item) {
      if (item.kind === 'calendar.event' && item.event) {
        // Created through the API only now that the person validated; any failure leaves the creation link in the item as fallback.
        // The returned promise never rejects.
        return (async () => {
          try {
            const created = await provider().client.createEvent(item.event);
            journal({ title: 'Événement créé dans Google Agenda', detail: item.event.title + ' · ' + item.event.start + (created.htmlLink ? ' · ' + created.htmlLink : '') });
          } catch (error) {
            journal({ title: 'Événement non créé dans Google Agenda', detail: item.title + ' · ' + String(error.message).slice(0, 300) + ' · utilise le lien de création de la proposition.' });
          }
        })();
      }
      if (item.kind !== 'graph.link') return;
      const { source, relation, target } = item.link || {};
      store.link(entityFor(source), relation, entityFor(target), now(), 'agent');
    },
    /**
     * The capabilities of the assistant context, present once an account is connected.
     * @param {(kind: string, proposal: { title: string, text: string }, decorate?: (item: any) => void) => { id: string }} enqueue
     * @param {{ direct?: boolean }} [options] direct: the person asked live, in a discussion; calendar.createEvent is offered.
     * @returns {Partial<import('./capabilities/capabilities.js').AssistantCapabilities>}
     */
    capabilities(enqueue, { direct = false } = {}) {
      if (!account()) return {};
      return {
        mail: {
          async search({ query = 'in:inbox newer_than:2d', max = 20 } = {}) {
            const { account: current, me, client } = provider();
            return ingest(current, me, await client.search(String(query).slice(0, 500), Math.min(Math.max(1, Number(max) || 20), 50))).map(summaryOf);
          },
          async read(id) {
            const { account: current, me, client } = provider();
            const message = await client.read(String(id));
            if (!ingest(current, me, [message]).length) throw new Error('Ce mail est confidentiel : il est exclu du traitement par les agents.');
            return { ...summaryOf(message), body: clip(message.body, 20_000) };
          },
          async thread(threadId) {
            const { account: current, me, client } = provider();
            const messages = await client.thread(String(threadId));
            const visible = ingest(current, me, messages);
            if (visible.length < messages.length) throw new Error('Cette conversation est confidentielle : elle est exclue du traitement par les agents.');
            return visible.slice(-20).map(message => ({ ...summaryOf(message), body: clip(message.body, 6000) }));
          },
          label(id, label) {
            if (!mailLabels.includes(label)) throw new Error('Étiquette inconnue. Choisis parmi : ' + mailLabels.join(', ') + '.');
            const saved = store.message(String(id));
            if (!saved || confidential(saved)) throw new Error('Mail introuvable.');
            store.setLabel(saved.id, label);
            return { id: saved.id, label };
          },
          async draft({ to, cc = [], subject, body }) {
            const { client } = provider();
            const recipients = [].concat(to || []).map(normalizeAddress).filter(Boolean);
            if (!recipients.length || !String(subject || '').trim() || !String(body || '').trim()) throw new Error('Un brouillon demande un destinataire, un objet et un texte.');
            const created = await client.createDraft(rawMessage({ to: recipients, cc: [].concat(cc).map(normalizeAddress).filter(Boolean), subject, body: clip(body, 20_000) }));
            journal({ title: 'Brouillon préparé dans Gmail', detail: subject + ' · ' + recipients.join(', ') });
            return { draftId: created.id };
          },
          async draftReply(id, body) {
            const { account: current, me, client } = provider();
            const message = await client.read(String(id));
            if (!ingest(current, me, [message]).length) throw new Error('Ce mail est confidentiel : il est exclu du traitement par les agents.');
            if (!String(body || '').trim()) throw new Error('Le brouillon de réponse est vide.');
            const to = normalizeAddress(message.from) === me ? message.to : [message.replyTo || message.from];
            const subject = /^re\s*:/i.test(message.subject) ? message.subject : 'Re: ' + message.subject;
            const created = await client.createDraft(rawMessage({ to, subject, body: clip(body, 20_000), inReplyTo: message.messageId, references: message.references }), message.threadId);
            journal({ title: 'Brouillon de réponse préparé dans Gmail', detail: subject + ' · ' + to.join(', ') });
            return { draftId: created.id, threadId: message.threadId };
          },
          followUps,
        },
        calendar: {
          async events({ from = now(), to = new Date(Date.parse(now()) + 7 * day).toISOString(), max = 50 } = {}) {
            const { client } = provider();
            const events = await client.events(new Date(from).toISOString(), new Date(to).toISOString(), Math.min(Math.max(1, Number(max) || 50), 250));
            for (const event of events) store.ingestEvent(event, now());
            return events;
          },
          async availability({ from = now(), to = new Date(Date.parse(now()) + 7 * day).toISOString() } = {}) {
            const events = (await this.events({ from, to, max: 250 })).filter(event => !event.allDay);
            const busy = [];
            for (const { start, end } of events.map(event => ({ start: new Date(event.start).toISOString(), end: new Date(event.end).toISOString() }))) {
              const last = busy.at(-1);
              if (last && start <= last.end) last.end = end > last.end ? end : last.end;
              else busy.push({ start, end });
            }
            const free = [];
            let cursor = new Date(from).toISOString();
            for (const slot of busy) {
              if (slot.start > cursor) free.push({ start: cursor, end: slot.start });
              if (slot.end > cursor) cursor = slot.end;
            }
            if (cursor < new Date(to).toISOString()) free.push({ start: cursor, end: new Date(to).toISOString() });
            return { busy, free };
          },
          ...(direct ? {
            // Only in a discussion: the person's own message is the validation, so the inbox step is skipped.
            async createEvent({ title, start, end, attendees = [], text = '' }) {
              const [begin, finish] = [new Date(start), new Date(end)];
              if (Number.isNaN(begin.getTime()) || Number.isNaN(finish.getTime()) || finish <= begin) throw new Error('Indique un début et une fin valides.');
              if (!String(title || '').trim()) throw new Error('Donne un titre à l’événement.');
              const event = { title: String(title).slice(0, 300), start: begin.toISOString(), end: finish.toISOString(),
                attendees: [].concat(attendees).map(normalizeAddress).filter(Boolean), text: String(text || '').slice(0, 5000) };
              const created = await provider().client.createEvent(event);
              journal({ title: 'Événement créé dans Google Agenda', detail: event.title + ' · ' + event.start + (created.htmlLink ? ' · ' + created.htmlLink : '') });
              return { id: created.id, link: created.htmlLink || '', ...event };
            },
          } : {}),
          proposeEvent({ title, start, end, attendees = [], text = '' }) {
            const [begin, finish] = [new Date(start), new Date(end)];
            if (Number.isNaN(begin.getTime()) || Number.isNaN(finish.getTime()) || finish <= begin) throw new Error('Indique un début et une fin valides.');
            const stamp = date => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
            const link = 'https://calendar.google.com/calendar/render?' + new URLSearchParams({ action: 'TEMPLATE', text: String(title || ''),
              dates: stamp(begin) + '/' + stamp(finish), add: [].concat(attendees).join(','), details: String(text || '').slice(0, 1500) });
            return enqueue('calendar.event', { title, text: (text ? text + '\n\n' : '') + 'Du ' + begin.toISOString() + ' au ' + finish.toISOString() +
              (attendees.length ? '\nParticipants : ' + [].concat(attendees).join(', ') : '') + '\n\n[Créer l’événement dans Google Agenda](' + link + ')' },
            item => { item.event = { title: String(title || '').slice(0, 300), start: begin.toISOString(), end: finish.toISOString(),
              attendees: [].concat(attendees).map(normalizeAddress).filter(Boolean), text: String(text || '').slice(0, 5000) }; });
          },
        },
        graph: {
          contact,
          neighbors(entity, { limit = 20, since = '' } = {}) {
            return store.neighbors(entityFor(entity), { limit: Number(limit) || 20, since: String(since || '') })
              .filter(item => item.kind !== 'thread' || !store.confidentialThread(item.id.slice(7)));
          },
          proposeLink({ source, relation, target, reason }) {
            if (!Object.hasOwn(linkRelations, relation)) throw new Error('Relation inconnue. Choisis parmi : ' + Object.keys(linkRelations).join(', ') + '.');
            const [from, to] = [entityFor(source), entityFor(target)];
            if (store.hasLink(from, relation, to)) return { id: null, existing: true };
            const name = id => store.entity(id)?.name || id.replace(/^\w+:/, '');
            return enqueue('graph.link', { title: name(from) + ' ' + linkRelations[relation] + ' ' + name(to), text: String(reason || 'Lien proposé par l’agent.') },
              item => { item.link = { source: from, relation, target: to }; });
          },
        },
      };
    },
    close: () => store.close(),
  };
}
