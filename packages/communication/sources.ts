import type { Repo, SourceSelection } from '../core/types.js';
import { errorMessage } from '../core/errors.js';
import { videoTopic } from './video/style.js';
import { get } from 'node:https';
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { repoBase, localGit } from '../development/git.js';
import { baseDocuments, boundedPaths, readablePaths, readFiles } from '../development/evidence.js';

type FetchPage = (href: string) => Promise<{ text: string; html?: string }>;
type Resolve = (hostname: string) => Promise<{ address: string }>;

const reserved = new BlockList();
for (const subnet of ['0.0.0.0/8','10.0.0.0/8','100.64.0.0/10','127.0.0.0/8','169.254.0.0/16',
  '172.16.0.0/12','192.0.0.0/24','192.0.2.0/24','192.88.99.0/24','192.168.0.0/16',
  '198.18.0.0/15','198.51.100.0/24','203.0.113.0/24','224.0.0.0/3','168.63.129.16/32']) {
  const [address, bits] = subnet.split('/');
  reserved.addSubnet(address, Number(bits));
}

export function publicPage(value: string) {
  const url = URL.parse(value);
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port || url.href.length > 2000 ||
    !url.hostname.includes('.') || url.hostname.includes(':') || isIP(url.hostname) || /\.(localhost|local|internal)\.?$/i.test(url.hostname)) {
    throw new Error('Indique une page HTTPS publique sans identifiants, avec un nom de domaine.');
  }
  url.hash = '';
  return url.href;
}

function groupSites(pages: string[]) {
  const sites = new Map<string, string[]>();
  for (const href of pages) {
    const host = new URL(href).origin;
    if (!sites.has(host)) sites.set(host, []);
    if (sites.size > 3) throw new Error('Choisis trois sites maximum.');
    if (sites.get(host)!.push(href) > 5) throw new Error('Choisis cinq liens maximum par site.');
  }
  return sites;
}

export function sourcesFor({ sourceRepo = '', sourcePages = '' }) {
  const pages = [...new Set(String(sourcePages).split(/\s+/).filter(Boolean).map(publicPage))];
  groupSites(pages);
  return sourceRepo || pages.length ? { repo: String(sourceRepo), pages, explore: true } : undefined;
}

export function pageText(body: string) {
  return body.replace(/<(script|style|svg|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<[^<>]*>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim().slice(0, 6000);
}

async function download(href: string, types: string[], resolve: Resolve = hostname => lookup(hostname, { family: 4 })) {
  const url = new URL(publicPage(href));
  const signal = AbortSignal.timeout(10000);
  const { address } = await Promise.race([resolve(url.hostname), new Promise<never>((_, reject) =>
    signal.addEventListener('abort', () => reject(new Error('Délai DNS dépassé.')), { once: true }))]);
  if (isIP(address) !== 4 || reserved.check(address)) throw new Error('Adresse réseau non publique.');
  // Connect directly to the checked address, preserving TLS verification and the HTTP host.
  const response = await new Promise<import("node:http").IncomingMessage>((accept, reject) => {
    get({ hostname: address, servername: url.hostname, headers: { Host: url.hostname, Accept: types.join(', ') },
      path: url.pathname + url.search, agent: false, signal }, accept).on('error', reject);
  });
  const type = response.headers['content-type']?.split(';')[0].trim().toLowerCase() || '';
  if (response.statusCode !== 200 || !types.includes(type)) {
    response.destroy();
    throw new Error('Page inaccessible ou format refusé (' + response.statusCode + '). Utilise le lien direct.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response) {
    size += chunk.length;
    if (size > 1_000_000) throw new Error('Page trop volumineuse (1 Mo maximum).');
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  return { body: type.startsWith('image/') ? '' : bytes.toString('utf8'), type, url, bytes };
}

export async function readPage(href: string, resolve?: Resolve) {
  const { body, type, url } = await download(href, ['text/html','text/plain','text/markdown'], resolve);
  const text = type === 'text/html' ? pageText(body) : body.trim().slice(0, 6000);
  if (!text) throw new Error('Aucun texte lisible.');
  return { href: url.href, text, html: type === 'text/html' ? body : '' };
}

// One hop from the supplied URLs. Never follow forms, query links or other hosts.
function relatedLinks(html: string, href: string) {
  const base = new URL(href);
  const links = new Map();
  for (const tag of html.match(/<a\s[^<>]*>/gi) || []) {
    const raw = attribute(tag, 'href')?.trim();
    if (!raw || raw.startsWith('#') || raw.includes('?')) continue;
    const url = URL.parse(raw, base.href);
    if (!url || url.origin !== base.origin || url.username || url.password || url.href.length > 2000) continue;
    url.hash = '';
    let path;
    try { path = decodeURIComponent(url.pathname).toLowerCase().normalize('NFD').replace(/\p{M}/gu, ''); }
    catch { continue; }
    if (/logout|login|delete|unsubscribe|signout|connexion|supprimer|desabonn|admin|\/api\/|\.[a-z0-9]+$/i.test(path.replace(/\.html?$/, ''))) continue;
    const rank = [/features?|fonctionnalites?|products?|produits?|solutions?/, /about|a-propos|presentation|mission|overview/,
      /docs?|guides?|getting-started|demarrer|use-cases|cas-usage/, /pricing|tarifs?|changelog|blog|actualites/]
      .findIndex(pattern => pattern.test(path));
    if (rank >= 0) links.set(url.href, rank);
    if (links.size >= 100) break;
  }
  return [...links];
}

async function readSite(seeds: string[], explore: boolean, fetchPage: FetchPage) {
  const pages = [];
  const candidates = new Map();
  for (const href of seeds) {
    try {
      const { text, html = '' } = await fetchPage(href);
      pages.push({ href, text });
      if (explore) for (const [link, rank] of relatedLinks(html, href)) {
        if (!seeds.includes(link)) candidates.set(link, rank);
      }
    } catch (error) { throw new Error(new URL(href).hostname + ' · ' + errorMessage(error)); }
  }
  const selected = [...candidates].sort((a,b) => a[1] - b[1]).slice(0, 5 - pages.length);
  for (const [href] of selected) {
    const extra = await fetchPage(href).catch(() => null);
    if (extra) pages.push({ href, text: extra.text });
  }
  const budget = Math.floor(6000 / pages.length);
  return pages.map(({ href, text }) => ({ href, text: text.slice(0, budget) }));
}

export async function collectSources(sources: SourceSelection | undefined, repos: Repo[], fetchPage: FetchPage = readPage) {
  if (!sources) return;
  let git;
  if (sources.repo) {
    const repo = repos.find(item => item.id === sources.repo && item.path);
    if (!repo) throw new Error('Dépôt inaccessible. Vérifie le module Dev et les droits GitHub de l’agent.');
    const base = await repoBase(repo);
    const paths = readablePaths(base);
    const docs = [...new Set([...paths.filter(p => /^changelog\.md$/i.test(p)), ...baseDocuments(base)])];
    const { files } = await readFiles(base, docs.slice(0, 6), 14000);
    git = { name: repo.name, commit: base.sha, files, tree: boundedPaths(paths, 3000),
      recent: (await localGit(repo.path, ['log', '-8', '--format=%s', base.sha])).slice(0, 1600) };
  }
  const sites = groupSites(sources.pages);
  const pages = await Promise.all([...sites.values()].map(seeds => readSite(seeds, sources.explore, fetchPage)));
  return { git, pages: pages.flat() };
}

function attribute(tag: string, name: string) {
  const match = new RegExp('\\s' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i').exec(tag);
  return match && (match[1] || match[2] || match[3]);
}

export function detectBrand(html: string, styles = '') {
  const tags = html.match(/<meta\b[^<>]*>/gi) || [];
  const theme = tags.find(tag => attribute(tag, 'name') === 'theme-color');
  const css = styles + '\n' + [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map(m => m[1]).join('\n') +
    '\nbody{' + (attribute(html.match(/<body\b[^<>]*>/i)?.[0] || '', 'style') || '') + '}';
  const variables = new Map([...css.matchAll(/(--[\w-]+)\s*:\s*([^;}]+)/g)].map(m => [m[1], m[2]]));
  const expanded = css.replace(/var\(\s*(--[\w-]+)\s*\)/g, (all, key) => variables.get(key) || all);
  const color = (value: string | null | undefined) => {
    const hex = value?.match(/#([\da-f]{6}|[\da-f]{3})\b/i)?.[1];
    if (hex) return '#' + (hex.length === 3 ? [...hex].map(c => c+c).join('') : hex).toLowerCase();
    const rgb = value?.match(/rgb\(\s*(\d{1,3})[,\s]+(\d{1,3})[,\s]+(\d{1,3})\s*\)/i)?.slice(1).map(Number);
    if (rgb?.every(n => n <= 255)) return '#' + rgb.map(n => n.toString(16).padStart(2,'0')).join('');
  };
  const body = [...expanded.matchAll(/\b(?:body|html)\s*\{([^{}]*)\}/gi)].map(m => m[1]).join(';');
  const background = color(body.match(/background(?:-color)?\s*:\s*([^;]+)/i)?.[1]) ||
    color(expanded.match(/--(?:color-)?(?:bg|background|surface)\s*:\s*([^;}]+)/i)?.[1]);
  const accent = [expanded.match(/--(?:color-)?(?:accent|primary|brand)(?:-color|-500)?\s*:\s*([^;}]+)/i)?.[1],
    theme && attribute(theme, 'content'), expanded.match(/\b(?:button|btn|cta)\b[^{}]{0,80}\{[^{}]*?background(?:-color)?\s*:\s*([^;}]+)/i)?.[1]]
    .map(color).find(c => c && c !== background);
  const family = (body + ';' + expanded).match(/font-family\s*:\s*([^;}]+)/i)?.[1];
  const font = family ? /mono|courier|consolas/i.test(family) ? 'monospace' :
    /georgia|times|(?:^|[,\s])serif\b/i.test(family) ? 'Georgia' : 'sans-serif' : undefined;
  if (!background && !accent && !font) throw new Error('Aucun style reconnu. Renseigne la charte manuellement.');
  return { background, accent, font };
}

export async function importBrand(site: string, load = download) {
  const { body, url } = await load(publicPage(site), ['text/html']);
  const sheets = new Set<string>();
  for (const tag of body.match(/<link\b[^<>]*>/gi) || []) {
    if (!/\bstylesheet\b/i.test(attribute(tag, 'rel') || '')) continue;
    const href = attribute(tag, 'href');
    const link = href && URL.parse(href.replaceAll('&amp;', '&'), url.href);
    if (link && link.origin === url.origin && !link.username && !link.password) sheets.add(link.href);
    if (sheets.size === 3) break;
  }
  const styles = await Promise.all([...sheets].map(href => load(href, ['text/css']).then(r => r.body).catch(() => '')));
  const logo = await findLogo(body, url, load);
  try {
    const brand = detectBrand(body, styles.join('\n'));
    // Keep only a known topic from the public page, never its raw text or instructions.
    const siteTopic = videoTopic(pageText(body).slice(0, 1500));
    return { ...brand, ...(logo ? { logo } : {}), ...(siteTopic ? { siteTopic } : {}) };
  } catch (error) {
    if (logo) return { logo };
    throw error;
  }
}

async function findLogo(html: string, url: URL, load: typeof download) {
  for (const tag of html.match(/<img\b[^<>]*>/gi) || []) {
    const src = attribute(tag, 'src');
    if (!src || !/logo/i.test([src, attribute(tag, 'class'), attribute(tag, 'alt')].join(' '))) continue;
    const link = URL.parse(src.replaceAll('&amp;', '&'), url.href);
    if (!link || link.origin !== url.origin || link.username || link.password || /\.svg$/i.test(link.pathname)) continue;
    const image = await load(link.href, ['image/png','image/jpeg']).catch(() => null);
    if (!image?.bytes || image.bytes.length > 300000) return;
    const prefix = image.bytes.subarray(0, 8).toString('hex');
    if ((image.type === 'image/png' && prefix === '89504e470d0a1a0a') ||
        (image.type === 'image/jpeg' && prefix.startsWith('ffd8ff'))) {
      return 'data:' + image.type + ';base64,' + image.bytes.toString('base64');
    }
    return;
  }
}
