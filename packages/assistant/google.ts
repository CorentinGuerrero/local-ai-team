// Google OAuth (authorization code with PKCE) and the calls of the mail and calendar providers.
// The scopes allow reading mail, creating drafts, reading the calendar and creating events (only after
// validation in the inbox). Sending is never called: there is no function here that reaches the Gmail send endpoints.
import type { CalendarEvent } from '../capabilities/capabilities.js';
import type { Brand, Deck } from '../core/types.js';
import { createHash, randomBytes } from 'node:crypto';
import { deckFont, deckScenes } from '../visuals/deck.js';

interface MailHeader { name: string; value: string }
interface MailPart {
  mimeType?: string;
  body?: { data?: string };
  parts?: MailPart[];
  headers?: MailHeader[];
}
/** Message as the Gmail API returns it. */
interface RawMessage {
  id: string;
  threadId: string;
  internalDate?: string;
  snippet?: string;
  labelIds?: string[];
  payload?: MailPart;
}
/** Event as the Calendar API returns it. */
interface GoogleEvent {
  id: string;
  status?: string;
  summary?: string;
  location?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  organizer?: { email?: string };
  attendees?: { email?: string }[];
}
export type MailMessage = ReturnType<typeof normalizeMessage>;

export const googleScopes = Object.freeze([
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.compose',
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/calendar.events',
]);
const authorizeEndpoint = 'https://accounts.google.com/o/oauth2/v2/auth';
const tokenEndpoint = 'https://oauth2.googleapis.com/token';
const revokeEndpoint = 'https://oauth2.googleapis.com/revoke';
const gmail = 'https://gmail.googleapis.com/gmail/v1/users/me';
const calendar = 'https://www.googleapis.com/calendar/v3/calendars/primary';

const base64url = (buffer: Buffer) => buffer.toString('base64url');
export function pkcePair() {
  const verifier = base64url(randomBytes(48));
  return { verifier, challenge: base64url(createHash('sha256').update(verifier).digest()) };
}

export function authorizationUrl({ clientId, redirectUri, state, challenge, documents = false }: { clientId: string; redirectUri: string; state: string; challenge: string; documents?: boolean }) {
  const url = new URL(authorizeEndpoint);
  url.search = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: documents ? fileScope : googleScopes.join(' '),
    code_challenge: challenge, code_challenge_method: 'S256', state, access_type: 'offline', prompt: 'consent', include_granted_scopes: 'false' }).toString();
  return url.toString();
}

async function tokenRequest(params: Record<string, string>) {
  const response = await fetch(tokenEndpoint, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(), signal: AbortSignal.timeout(20_000) });
  const body =  ((await response.json().catch(() => ({}))) as any);
  if (!response.ok) {
    const reason = body.error === 'invalid_grant' ? 'L’autorisation Google a expiré ou a été retirée. Reconnecte le compte.' : body.error_description || body.error || 'HTTP ' + response.status;
    throw Object.assign(new Error('Google refuse la demande : ' + reason), { code: body.error });
  }
  return body;
}
export const exchangeCode = ({ clientId, clientSecret, redirectUri, code, verifier }: { clientId: string; clientSecret: string; redirectUri: string; code: string; verifier: string }) =>
  tokenRequest({ client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, code, code_verifier: verifier, grant_type: 'authorization_code' });
export const refreshAccess = ({ clientId, clientSecret, refreshToken }: { clientId: string; clientSecret: string; refreshToken: string }) =>
  tokenRequest({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' });
export async function revokeToken(token: string) {
  const response = await fetch(revokeEndpoint, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token }).toString(), signal: AbortSignal.timeout(15_000) });
  // An already revoked or expired token is a success for the person: access is gone.
  if (!response.ok && response.status !== 400) throw new Error('Révocation Google impossible (HTTP ' + response.status + ').');
}

const header = (headers: MailHeader[] | undefined, name: string) => headers?.find(item => item.name.toLowerCase() === name.toLowerCase())?.value || '';
// "Ana Lima <ana@x.fr>, bob@y.fr" → [{ name, email }]
export function parseAddresses(value: unknown) {
  const found = [];
  for (const part of String(value || '').match(/(?:"[^"]*"|[^,])+/g) || []) {
    const match = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(part) || /^\s*()([^\s<>]+@[^\s<>]+)\s*$/.exec(part);
    if (match) found.push({ name: match[1].trim(), email: match[2].trim() });
  }
  return found;
}
function decodeBody(part: MailPart | undefined): string {
  if (!part) return '';
  if (part.mimeType === 'text/plain' && part.body?.data) return Buffer.from(part.body.data, 'base64url').toString('utf8');
  for (const child of part.parts || []) {
    const text = decodeBody(child);
    if (text) return text;
  }
  if (part.mimeType === 'text/html' && part.body?.data) {
    return Buffer.from(part.body.data, 'base64url').toString('utf8').replace(/<(style|script)[\s\S]*?<\/\1>/gi, '').replace(/<br\s*\/?>|<\/p>/gi, '\n')
      .replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\n{3,}/g, '\n\n');
  }
  return '';
}
/** Provider-independent message: what the mail capability and the graph work with. */
export function normalizeMessage(raw: RawMessage) {
  const headers = raw.payload?.headers;
  const from = parseAddresses(header(headers, 'From'))[0];
  const to = parseAddresses(header(headers, 'To'));
  const cc = parseAddresses(header(headers, 'Cc'));
  const names = Object.fromEntries([from, ...to, ...cc].filter(item => item?.name).map(item => [item.email, item.name]));
  const date = raw.internalDate ? new Date(Number(raw.internalDate)).toISOString() : new Date(header(headers, 'Date') || 0).toISOString();
  return { id: raw.id, threadId: raw.threadId, from: from?.email || '', to: to.map(item => item.email), cc: cc.map(item => item.email), names,
    subject: header(headers, 'Subject'), date, snippet: raw.snippet || '', unread: (raw.labelIds || []).includes('UNREAD'),
    messageId: header(headers, 'Message-ID') || header(headers, 'Message-Id'), references: header(headers, 'References'),
    replyTo: parseAddresses(header(headers, 'Reply-To'))[0]?.email || '', body: decodeBody(raw.payload) };
}

const encodeHeader = (value: string) => /^[\x20-\x7e]*$/.test(value) ? value : '=?UTF-8?B?' + Buffer.from(value, 'utf8').toString('base64') + '?=';
const singleLine = (value: unknown) => String(value || '').replace(/[\r\n]+/g, ' ').trim();
export function rawMessage({ to, cc = [], subject, body, inReplyTo = '', references = '' }: { to: string[]; cc?: string[]; subject: string; body: string; inReplyTo?: string; references?: string }) {
  const lines = ['To: ' + to.map(singleLine).join(', '), ...(cc.length ? ['Cc: ' + cc.map(singleLine).join(', ')] : []),
    'Subject: ' + encodeHeader(singleLine(subject)), ...(inReplyTo ? ['In-Reply-To: ' + singleLine(inReplyTo), 'References: ' + singleLine((references + ' ' + inReplyTo).trim())] : []),
    'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '',
    Buffer.from(String(body), 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n')];
  return Buffer.from(lines.join('\r\n'), 'utf8').toString('base64url');
}

/** Gmail and Calendar calls, with an access token obtained on demand. */
export function googleClient(accessToken: () => Promise<string>) {
  async function call(url: string, options: RequestInit = {}) {
    const response = await fetch(url, { ...options, headers: { Authorization: 'Bearer ' + await accessToken(), ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
      signal: AbortSignal.timeout(30_000) });
    const body =  ((await response.json().catch(() => ({}))) as any);
    if (!response.ok) throw new Error('Google répond HTTP ' + response.status + (body.error?.message ? ' : ' + body.error.message : '') + '.');
    return body;
  }
  return {
    profile: () => call(gmail + '/profile'),
    async search(query: string, max: number) {
      const listed = await call(gmail + '/messages?' + new URLSearchParams({ q: query, maxResults: String(max) }));
      return Promise.all((listed.messages || []).map(({ id }: { id: string }) => call(gmail + '/messages/' + encodeURIComponent(id) + '?' +
        new URLSearchParams( (([['format', 'metadata'], ...['From', 'To', 'Cc', 'Subject', 'Date', 'Message-ID', 'References', 'Reply-To'].map(name => ['metadataHeaders', name])]) as [string, string][])))
        .then(normalizeMessage)));
    },
    read: async (id: string) => normalizeMessage(await call(gmail + '/messages/' + encodeURIComponent(id) + '?format=full')),
    thread: async (id: string) => ((await call(gmail + '/threads/' + encodeURIComponent(id) + '?format=full')).messages || []).map(normalizeMessage),
    createDraft: (raw: string, threadId?: string) => call(gmail + '/drafts', { method: 'POST', body: JSON.stringify({ message: { raw, ...(threadId ? { threadId } : {}) } }) }),
    /** Creates an event on the primary calendar; guests are invited by Google when there are any. */
    createEvent: ({ title, start, end, attendees = [], text = '' }: { title: string; start: string; end: string; attendees?: string[]; text?: string }) => call(calendar + '/events?' + new URLSearchParams({ sendUpdates: attendees.length ? 'all' : 'none' }),
      { method: 'POST', body: JSON.stringify({ summary: title, description: text, start: { dateTime: start }, end: { dateTime: end }, attendees: attendees.map(email => ({ email })) }) }),
    async events(from: string, to: string, max: number): Promise<CalendarEvent[]> {
      const listed = await call(calendar + '/events?' + new URLSearchParams({ timeMin: from, timeMax: to, singleEvents: 'true', orderBy: 'startTime', maxResults: String(max) }));
      return (listed.items || []).filter((item: GoogleEvent) => item.status !== 'cancelled').map((item: GoogleEvent) => ({ id: item.id, title: item.summary || '(sans titre)',
        start: item.start?.dateTime || item.start?.date || '', end: item.end?.dateTime || item.end?.date || '', allDay: !item.start?.dateTime,
        location: item.location || '', organizer: item.organizer?.email || '', attendees: (item.attendees || []).flatMap(attendee => attendee.email || []) }));
    },
  };
}

export const fileScope = 'https://www.googleapis.com/auth/drive.file';

// Only POST to a new document and its own batchUpdate endpoint. No Drive listing or file lookup.
/** Turns the laid out slides into native, editable elements. Slides are 720 points wide by default. */
export function slideRequests(deck: Deck, { brand = {}, name = '' }: { brand?: Brand, name?: string } = {}) {
  // The native Slides endpoint has no arbitrary SVG path shape. Reserve no empty drawing column.
  const native = { slides: deck.slides.map(({ svg, ...slide }) => slide) };
  const scenes = deckScenes(native, { brand, name, format: 'landscape' });
  const { google: fontFamily } = deckFont(brand);
  const scale = 720 / scenes[0].width;
  const pt = (value: number) => ({ magnitude: Math.round(value * 100) / 100, unit: 'PT' });
  const solid = (hex: string) => ({ solidFill: { color: { rgbColor: rgb(hex) } } });
  const rgb = (hex: string) => Object.fromEntries(['red', 'green', 'blue'].map((key, i) => [key, parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16) / 255]));
  // Text boxes keep an inner margin that the API cannot remove.
  const inset = 7.2;
  return scenes.flatMap((scene, i) => {
    const pageObjectId = 'lat_page_' + i;
    return [{ createSlide: { objectId: pageObjectId, slideLayoutReference: { predefinedLayout: 'BLANK' } } },
      { updatePageProperties: { objectId: pageObjectId, pageProperties: { pageBackgroundFill: solid(scene.background) }, fields: 'pageBackgroundFill.solidFill.color' } },
      ...scene.shapes.filter(shape => shape.kind !== 'logo' && shape.kind !== 'path').flatMap((shape, n) => {
        const objectId = 'lat_shape_' + i + '_' + n;
        const text = shape.kind === 'text';
        const [x, y, w, h] = [shape.x, shape.y, shape.w, shape.h].map(value => value * scale);
        const margin = text ? inset : 0;
        const shapeType = text ? 'TEXT_BOX' : shape.kind === 'ellipse' ? 'ELLIPSE' : shape.radius ? 'ROUND_RECTANGLE' : 'RECTANGLE';

        const requests: any[] = [{ createShape: { objectId, shapeType, elementProperties: { pageObjectId, size: { width: pt(w + 2 * margin), height: pt(h + 2 * margin) },
          transform: { scaleX: 1, scaleY: 1, translateX: x - margin, translateY: y - margin, unit: 'PT' } } } }];
        if (!text) {
          const outline = shape.stroke ? { outlineFill: solid(shape.fill!), weight: pt(shape.stroke * scale) } : { propertyState: 'NOT_RENDERED' };
          return [...requests, { updateShapeProperties: { objectId,
            shapeProperties: { shapeBackgroundFill: shape.stroke ? { propertyState: 'NOT_RENDERED' } : solid(shape.fill!), outline },
            fields: shape.stroke ? 'shapeBackgroundFill.propertyState,outline.outlineFill.solidFill.color,outline.weight' : 'shapeBackgroundFill.solidFill.color,outline.propertyState' } }];
        }
        requests.push({ insertText: { objectId, text: shape.text } },
          { updateTextStyle: { objectId, textRange: { type: 'ALL' }, fields: 'fontSize,foregroundColor,weightedFontFamily',
            style: { fontSize: pt(shape.size * scale), foregroundColor: { opaqueColor: { rgbColor: rgb(shape.color) } }, weightedFontFamily: { fontFamily, weight: shape.weight } } } },
          { updateParagraphStyle: { objectId, textRange: { type: 'ALL' }, fields: 'alignment,lineSpacing',
            style: { alignment: { left: 'START', center: 'CENTER', right: 'END' }[shape.align as 'left'], lineSpacing: Math.round(shape.leading / 1.366 * 100) } } });
        const start = shape.highlight ? shape.text.indexOf(shape.highlight) : -1;
        if (start >= 0) requests.push({ updateTextStyle: { objectId, textRange: { type: 'FIXED_RANGE', startIndex: start, endIndex: start + shape.highlight.length },
          style: { foregroundColor: { opaqueColor: { rgbColor: rgb(shape.highlightColor) } } }, fields: 'foregroundColor' } });
        return requests;
      })];
  });
}

export async function createGoogleFile(token: string, { format, title, text, deck, brand, name }: { format: string, title: string, text?: string, deck?: Deck, brand?: Brand, name?: string }) {
  const slides = format === 'slides';
  if (!slides && format !== 'doc') throw new Error('Format Google inconnu.');
  if (slides && !deck?.slides?.length) throw new Error('Plan des slides manquant. Propose à nouveau les slides.');

  const requests: any[] = slides ? slideRequests(deck!, { brand, name }) : [{ insertText: { location: { index: 1 }, text } }];
  const base = slides ? 'https://slides.googleapis.com/v1/presentations' : 'https://docs.googleapis.com/v1/documents';
  async function send(url: string, body: object) {
    const response = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error('Google a refusé la création (HTTP ' + response.status + ').');
    return  ((await response.json()) as any);
  }
  const created = await send(base, { title });
  const id = slides ? created.presentationId : created.documentId;
  if (!id || !/^[\w-]+$/.test(id)) throw new Error('Identifiant Google manquant.');
  const url = 'https://docs.google.com/' + (slides ? 'presentation' : 'document') + '/d/' + id + '/edit';
  // A new presentation starts with an empty slide.
  if (slides && created.slides?.[0]?.objectId) requests.push({ deleteObject: { objectId: created.slides[0].objectId } });
  try { await send(base + '/' + id + ':batchUpdate', { requests }); }
  catch { throw Object.assign(new Error('Fichier créé, mais contenu non confirmé. Vérifie le fichier avant de réessayer.'), { url }); }
  return url;
}
