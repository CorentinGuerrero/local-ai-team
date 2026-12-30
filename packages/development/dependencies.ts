// Checks the packages a proposal adds or changes, before they are installed: they must exist, and carry no
// known serious vulnerability. No agent and no token. Only public package names and versions leave the machine,
// to the registry npm or pip would ask anyway and to OSV.dev, the open vulnerability database.
import type { DependencyCheck, DependencyFinding, Patch, Repo, Task } from '../core/types.js';
import { errorMessage } from '../core/errors.js';
import { createHash } from 'node:crypto';
import { localGit } from './git.js';

type Ecosystem = 'npm' | 'PyPI' | 'Go' | 'crates.io';
type Fetcher = typeof fetch;
interface Direct { ecosystem: Ecosystem; file: string; name: string; spec: string; locked?: string; before: string[]; lockedElsewhere?: boolean }
interface Installed { ecosystem: Ecosystem; file: string; name: string; version: string; before: string[] }
interface Changes { direct: Direct[]; installed: Installed[]; unverified: string[]; touched: boolean }
interface Vulnerability { id: string; summary?: string; details?: string; aliases?: string[]; withdrawn?: string;
  database_specific?: { severity?: string }; affected?: { package?: { name?: string }; ranges?: { events?: { fixed?: string }[] }[] }[] }

const npmRegistry = 'https://registry.npmjs.org/';
const ignored = /(^|\/)(?:node_modules|fixtures?|__fixtures__)\//;
const requirementsFile = /(^|\/)requirements(?:[-_.][\w-]+)?\.txt$/;
const lockFile = /(^|\/)(?:(?:package-lock|npm-shrinkwrap)\.json|pnpm-lock\.yaml|yarn\.lock|poetry\.lock|uv\.lock|Cargo\.lock|go\.mod)$/;
const unread = /(^|\/)(?:bun\.lockb?|pdm\.lock|Pipfile(?:\.lock)?|pom\.xml|build\.gradle(?:\.kts)?|libs\.versions\.toml|go\.sum|Cargo\.toml|Gemfile(?:\.lock)?|composer\.(?:json|lock))$/;
const npmName = /^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/i;
const folder = (path: string) => path.slice(0, path.lastIndexOf('/') + 1);
const parse = (text: string) => { try { return JSON.parse(text) as Record<string, any>; } catch { return null; } };
const sections = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];
const declared = (manifest: Record<string, any> | null) => new Map(sections.flatMap(key => Object.entries(manifest?.[key] || {}))
  .filter((entry): entry is [string, string] => typeof entry[1] === 'string'));

/** The highest published version a simple npm range accepts: undefined when the range is not understood, null when none matches. */
export function resolveRange(spec: string, versions: string[], latest?: string): string | null | undefined {
  const range = spec.trim();
  if (['', '*', 'x', 'latest'].includes(range)) return latest;
  if (versions.includes(range.replace(/^[=v]+/, ''))) return range.replace(/^[=v]+/, '');
  const match = /^([~^]?)[=v]*(\d+)(?:\.(\d+|[x*]))?(?:\.(\d+|[x*]))?([-+][\w.+-]+)?$/i.exec(range);
  if (!match) return undefined;
  const [, sign, major] = match;
  const number = (part?: string) => part === undefined || /[x*]/i.test(part) ? null : Number(part);
  const [minor, patch] = [number(match[3]), number(match[4])];
  if (!sign && minor !== null && patch !== null) return null;
  // A range on a prerelease follows rules of its own.
  if (match[5]) return undefined;
  const low = [Number(major), minor ?? 0, patch ?? 0];
  const accepts = (version: number[]) => {
    if (version[0] !== low[0]) return false;
    const fixedMinor = sign === '^' ? low[0] === 0 && minor !== null : minor !== null;
    if (fixedMinor && version[1] !== low[1]) return false;
    if (sign === '^' && low[0] === 0 && low[1] === 0 && patch !== null && version[2] !== low[2]) return false;
    return version[1] !== low[1] ? version[1] > low[1] : version[2] >= low[2];
  };
  const candidates = versions.filter(version => /^\d+\.\d+\.\d+$/.test(version)).map(version => version.split('.').map(Number)).filter(accepts);
  if (!candidates.length) return null;
  return candidates.sort((a, b) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2])[0].join('.');
}

/** Packages listed by package-lock.json (version 2 or 3), from the public registry only. */
function lockedPackages(lock: Record<string, any> | null) {
  const packages = new Map<string, { name: string; version: string; public: boolean }>();
  for (const [path, entry] of Object.entries<any>(lock?.packages || {})) {
    if (!path.includes('node_modules/') || entry?.link || typeof entry?.version !== 'string') continue;
    packages.set(path, { name: entry.name || path.split('node_modules/').pop()!, version: entry.version,
      public: entry.inBundle === true || String(entry.resolved || '').startsWith(npmRegistry) });
  }
  return packages;
}

interface Locked { ecosystem: Ecosystem; name: string; version: string; public: boolean }

/** Packages of a lock file, or null when its format is not recognized. */
export function readLock(file: string, text: string): Locked[] | null {
  const name = file.split('/').pop()!;
  if (name.endsWith('.json')) {
    const lock = parse(text);
    return lock?.packages ? [...lockedPackages(lock).values()].map(item => ({ ecosystem: 'npm', ...item })) : null;
  }
  const lines = text.split(/\r?\n/);
  if (name === 'pnpm-lock.yaml') {
    if (!/^lockfileVersion:/m.test(text)) return null;
    const found: Locked[] = [];
    // Recent versions write two documents in the file, each with its packages.
    let inside = false;
    for (const line of lines) {
      if (/^\S/.test(line)) inside = /^packages:/.test(line);
      if (!inside) continue;
      const entry = /^ {2}['"]?\/?((?:@[^/@\s'"]+\/)?[^/@\s'"]+)[@/](\d[^\s'"():_]*)/.exec(line);
      if (entry) found.push({ ecosystem: 'npm', name: entry[1], version: entry[2], public: true });
      else if (/^ {2}\S/.test(line)) found.push({ ecosystem: 'npm', name: line.trim().replace(/['":]+$/g, '').slice(0, 80), version: '', public: false });
    }
    return found;
  }
  if (name === 'yarn.lock') {
    return text.split(/\r?\n(?=\S)/).flatMap((block): Locked[] => {
      const version = /^ {2}version:? "?([^"\s]+)"?/m.exec(block)?.[1];
      const header = /^"?((?:@[^/@\s]+\/)?[^/@\s"]+)@/.exec(block)?.[1];
      if (!version || !header) return [];
      const berry = /^ {2}resolution: "((?:@[^/@\s]+\/)?[^/@\s"]+)@([a-z]+):/m.exec(block);
      if (berry) return berry[2] === 'workspace' ? [] : [{ ecosystem: 'npm', name: berry[1], version, public: berry[2] === 'npm' }];
      const source = /^ {2}resolved "https:\/\/registry\.(?:yarnpkg\.com|npmjs\.org)\/((?:@[^/]+(?:\/|%2f))?[^/]+)\/-\//mi.exec(block)?.[1];
      return [{ ecosystem: 'npm', name: source ? decodeURIComponent(source) : header, version, public: Boolean(source) }];
    });
  }
  if (name === 'go.mod') {
    const own = /^module\s+(\S+)/m.exec(text)?.[1];
    if (!own) return null;
    // Modules of the same owner are likely private, and go.mod does not say so: they are not named outside.
    const owner = own.split('/').slice(0, 2).join('/');
    return [...text.matchAll(/^(?:require\s+|\s+)([\w.-]+\.[\w-]+\/\S+)\s+v(\d[^\s/]*)/gm)].map(match => ({ ecosystem: 'Go', name: match[1], version: match[2].replace(/\+incompatible$/, ''),
      public: match[1] !== owner && !match[1].startsWith(owner + '/') }));
  }
  if (!/^\[\[package\]\]/m.test(text)) return text.trim() ? null : [];
  return text.split(/^\[\[package\]\]/m).slice(1).flatMap((block): Locked[] => {
    const value = (key: string) => new RegExp('^' + key + '\\s*=\\s*"([^"]+)"', 'm').exec(block)?.[1];
    const [label, version] = [value('name'), value('version')];
    if (!label || !version) return [];
    if (name === 'Cargo.lock') {
      const source = value('source');
      return source ? [{ ecosystem: 'crates.io', name: label, version, public: source === 'registry+https://github.com/rust-lang/crates.io-index' }] : [];
    }
    if (name === 'uv.lock') {
      if (/^source\s*=\s*\{\s*(?:virtual|editable|directory)/m.test(block)) return [];
      return [{ ecosystem: 'PyPI', name: label, version, public: /^source\s*=\s*\{\s*registry\s*=\s*"https:\/\/pypi\.org\//m.test(block) }];
    }
    return [{ ecosystem: 'PyPI', name: label, version, public: !/^\[package\.source\]/m.test(block) }];
  });
}

/** Dependencies of a pyproject.toml, written like the lines of a requirements file. */
export function pyprojectRequirements(text: string) {
  const lines: string[] = [];
  let section = '', open = false;
  const quoted = (line: string) => { for (const match of line.matchAll(/"([^"]+)"|'([^']+)'/g)) lines.push(match[1] || match[2]); };
  for (const line of text.split(/\r?\n/)) {
    if (open) {
      quoted(line.replace(/(^|\s)#.*$/, ''));
      if (/^\s*\]|\]\s*(?:#.*)?$/.test(line)) open = false;
      continue;
    }
    const heading = /^\s*\[+([^\]]+)\]+/.exec(line);
    if (heading) {
      section = heading[1].trim();
      if (/^tool\.(?:uv\.index|poetry\.source)$/.test(section)) lines.push('--index-url privé');
      continue;
    }
    const entry = /^\s*([\w."'-]+)\s*=\s*(.*)$/.exec(line);
    if (!entry) continue;
    const list = section === 'project' ? entry[1] === 'dependencies' : ['project.optional-dependencies', 'dependency-groups'].includes(section);
    if (list && entry[2].startsWith('[')) {
      quoted(entry[2]);
      open = !/\]\s*(?:#.*)?$/.test(entry[2]);
    } else if (/^tool\.poetry\.(?:group\.[\w-]+\.|dev-)?dependencies$/.test(section) && entry[1] !== 'python') {
      const spec = /^["']([^"']*)["']/.exec(entry[2])?.[1] ?? /\bversion\s*=\s*["']([^"']*)["']/.exec(entry[2])?.[1];
      // Poetry writes an exact version without a sign.
      lines.push(spec === undefined ? entry[1] + ' @ autre' : entry[1] + (/^\d[\w.]*$/.test(spec) ? '==' + spec : spec === '*' ? '' : ' ' + spec));
    }
  }
  return lines.join('\n');
}

function requirements(text: string) {
  const found = new Map<string, string>();
  let privateIndex = false;
  const unread: string[] = [];
  for (const raw of text.replace(/\\\r?\n/g, ' ').split('\n')) {
    const line = raw.replace(/(^|\s)#.*$/, '').trim();
    if (!line) continue;
    if (/^(?:-i|--index-url|--extra-index-url|-f|--find-links)\b/.test(line)) { privateIndex = true; continue; }
    if (line.startsWith('-')) { if (/^(?:-e|--editable)\b/.test(line)) unread.push('un paquet éditable'); continue; }
    const match = /^([A-Za-z0-9][\w.-]*)\s*(?:\[[^\]]*\])?\s*([^;@]*)(@)?/.exec(line);
    if (!match || match[3] || /[:/]/.test(match[2])) { unread.push(match?.[1] || 'une ligne'); continue; }
    found.set(match[1].toLowerCase().replace(/[-_.]+/g, '-'), match[2].replace(/\s+--.*$/, '').replace(/[\s()]+/g, ''));
  }
  return { found, privateIndex, unread };
}

/** What a patch changes in the dependencies, read from Git at both commits. */
export async function dependencyChanges(patch: Patch): Promise<Changes> {
  const changes: Changes = { direct: [], installed: [], unverified: [], touched: false };
  const list = async (sha: string) => new Set((await localGit(patch.path, ['ls-tree', '-r', '-z', '--name-only', sha], { maxBytes: 64_000_000 })).split('\0').filter(Boolean));
  const touched = (patch.files as string[]).filter(path => !ignored.test(path) &&
    (/(^|\/)package\.json$/.test(path) || lockFile.test(path) || requirementsFile.test(path) || /(^|\/)pyproject\.toml$/.test(path) || unread.test(path)));
  if (!touched.length) return changes;
  const [before, after] = await Promise.all([list(patch.base), list(patch.sha)]);
  const read = (sha: string, names: Set<string>, path: string) => names.has(path) ? localGit(patch.path, ['show', sha + ':' + path], { maxBytes: 60_000_000 }) : Promise.resolve('');
  // A project registry changes where a name is looked up: those packages are never sent to the public one.
  const npmrc = new Map<string, string>();
  const privateNpm = async (directory: string, name: string) => {
    for (const path of new Set([directory + '.npmrc', '.npmrc'])) {
      if (!npmrc.has(path)) npmrc.set(path, await read(patch.sha, after, path));
      for (const line of npmrc.get(path)!.split('\n')) {
        const match = /^\s*(?:(@[^:\s]+):)?registry\s*=\s*(\S+)/.exec(line);
        if (match && !match[2].startsWith(npmRegistry.slice(0, -1)) && (!match[1] || name.startsWith(match[1] + '/'))) return true;
      }
    }
    return false;
  };
  let own: Set<string> | null = null;
  const ownPackages = async () => own ??= new Set((await Promise.all([...after].filter(path => /(^|\/)package\.json$/.test(path) && !ignored.test(path)).slice(0, 200)
    .map(async path => parse(await read(patch.sha, after, path))?.name))).filter(Boolean));

  for (const file of touched) {
    if (!after.has(file)) continue;
    const [old, text] = await Promise.all([read(patch.base, before, file), read(patch.sha, after, file)]);
    const beside = (name: string) => folder(file) + name;
    // These two only repeat, or declare, what the file read next to them already gives.
    if ((/(^|\/)go\.sum$/.test(file) && after.has(beside('go.mod'))) || (/(^|\/)Cargo\.toml$/.test(file) && touched.includes(beside('Cargo.lock')))) continue;
    if (unread.test(file)) {
      changes.touched = true;
      changes.unverified.push(file);
    } else if (requirementsFile.test(file) || file.endsWith('pyproject.toml')) {
      const toml = file.endsWith('.toml');
      const [previous, current] = [old, text].map(content => requirements(toml ? pyprojectRequirements(content) : content));
      const lockedElsewhere = toml && ['poetry.lock', 'uv.lock'].some(name => touched.includes(beside(name)));
      const updated = [...current.found].filter(([name, spec]) => previous.found.get(name) !== spec);
      if (updated.length || current.unread.length > previous.unread.length) changes.touched = true;
      changes.unverified.push(...current.unread.filter(item => !previous.unread.includes(item)).map(item => file + ' : ' + item));
      for (const [name, spec] of updated) {
        if (current.privateIndex) changes.unverified.push(name + ' (index privé)');
        else {
          const pinned = previous.found.get(name)?.match(/^==([\w.!+-]+)$/)?.[1];
          changes.direct.push({ ecosystem: 'PyPI', file, name, spec, before: pinned ? [pinned] : [], lockedElsewhere });
          if (/^==[\w.!+-]+$/.test(spec)) changes.installed.push({ ecosystem: 'PyPI', file, name, version: spec.slice(2), before: pinned ? [pinned] : [] });
        }
      }
    } else if (lockFile.test(file)) {
      const [previous, current] = [readLock(file, old) || [], readLock(file, text)];
      if (!current) { changes.touched = true; changes.unverified.push(file); continue; }
      const versions = new Map<string, string[]>();
      for (const { name, version } of previous) versions.set(name, [...(versions.get(name) || []), version]);
      const seen = new Set<string>();
      for (const item of current) {
        const known = versions.get(item.name) || [];
        if (known.includes(item.version) || seen.has(item.name + '@' + item.version)) continue;
        seen.add(item.name + '@' + item.version);
        changes.touched = true;
        if (!item.public || (item.ecosystem === 'npm' && await privateNpm(folder(file), item.name))) changes.unverified.push(item.name + ' (hors des registres publics)');
        else changes.installed.push({ ecosystem: item.ecosystem, file, name: item.name, version: item.version, before: known });
      }
    } else {
      const manifest = parse(text);
      if (!manifest) { changes.touched = true; changes.unverified.push(file + ' (illisible)'); continue; }
      const previous = declared(parse(old));
      const directory = folder(file);
      const lockPath = [...new Set([directory + 'package-lock.json', directory + 'npm-shrinkwrap.json', 'package-lock.json'])].find(path => after.has(path));
      const [locked, lockedBefore] = lockPath ? await Promise.all([[patch.sha, after], [patch.base, before]].map(async ([sha, names]) =>
        lockedPackages(parse(await read(sha as string, names as Set<string>, lockPath))))) : [];
      for (const [alias, declaredSpec] of declared(manifest)) {
        if (previous.get(alias) === declaredSpec) continue;
        let [name, spec] = [alias, declaredSpec.trim()];
        const target = /^npm:((?:@[^/]+\/)?[^@]+)(?:@(.*))?$/.exec(spec);
        if (target) [name, spec] = [target[1], target[2] || ''];
        if (/^(?:file|link|workspace|portal):/.test(spec) || (await ownPackages()).has(name)) continue;
        changes.touched = true;
        if (!npmName.test(name) || /[:/]/.test(spec)) changes.unverified.push(alias + ' (hors du registre npm)');
        else if (await privateNpm(directory, name)) changes.unverified.push(name + ' (registre privé)');
        else {
          const inner = lockPath && directory.startsWith(folder(lockPath)) ? directory.slice(folder(lockPath).length) : '';
          const entry = locked?.get(inner + 'node_modules/' + alias) || locked?.get('node_modules/' + alias);
          changes.direct.push({ ecosystem: 'npm', file, name, spec, locked: entry?.version,
            // The version comes from the lock file changed with it, read on its own.
            lockedElsewhere: ['pnpm-lock.yaml', 'yarn.lock'].some(lock => touched.includes(directory + lock) || touched.includes(lock)),
            before: [...[...(lockedBefore?.values() || [])].filter(item => item.name === name).map(item => item.version), ...(/^\d+\.\d+\.\d+$/.test(previous.get(alias) || '') ? [previous.get(alias)!] : [])] });
        }
      }
    }
  }
  return changes;
}

async function inParallel<T>(items: T[], action: (item: T) => Promise<void>, limit = 6) {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(limit, queue.length) }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await action(item);
  }));
}

/** JSON of a public service, null for a 404. Any other answer is an error, after a second attempt. */
async function ask(fetcher: Fetcher, url: string, options: RequestInit = {}): Promise<any> {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetcher(url, { ...options, signal: AbortSignal.timeout(20_000) });
      if (response.status === 404) return null;
      if (!response.ok) throw new Error('réponse ' + response.status);
      return await response.json();
    } catch (error) {
      if (attempt === 2) throw new Error(new URL(url).hostname + ' ne répond pas correctement (' + errorMessage(error).slice(0, 120) + ').');
      await new Promise(done => setTimeout(done, 500));
    }
  }
}

const levels = ['LOW', 'MODERATE', 'HIGH', 'CRITICAL'];
const levelNames: Record<string, string> = { LOW: 'faible', MODERATE: 'modérée', HIGH: 'élevée', CRITICAL: 'critique', MALICIOUS: 'paquet malveillant', '': 'inconnue' };
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, 140);

/** The same flaw published under several names counts once, with its highest known severity. */
function grouped(vulnerabilities: Vulnerability[]) {
  const groups: Vulnerability[][] = [];
  for (const item of vulnerabilities.filter(entry => !entry.withdrawn)) {
    const names = new Set([item.id, ...(item.aliases || [])]);
    const same = groups.filter(group => group.some(other => [other.id, ...(other.aliases || [])].some(id => names.has(id))));
    for (const group of same) groups.splice(groups.indexOf(group), 1);
    groups.push([...same.flat(), item]);
  }
  return groups.map(items => {
    const known = items.map(item => String(item.database_specific?.severity || '').toUpperCase()).filter(level => levels.includes(level));
    const severity = items.some(item => item.id.startsWith('MAL-')) ? 'MALICIOUS' : known.sort((a, b) => levels.indexOf(b) - levels.indexOf(a))[0] || '';
    const main = items.find(item => item.database_specific?.severity) || items[0];
    return { items, severity, id: main.id, summary: oneLine(main.summary || main.details || '') };
  });
}

/**
 * Checks what the proposals add. Returns null when no dependency changes. A service that does not answer gives
 * « failed », never « clean », and what cannot be read is listed in `unverified`. `online` tells whether a
 * repository may be checked, `allowed` returns the fingerprints a person accepted for it.
 */
export async function checkDependencies(patches: Patch[], { online = () => true, allowed = () => [], fetcher = fetch }: { online?: (repo: string) => boolean; allowed?: (repo: string) => string[]; fetcher?: Fetcher } = {}): Promise<DependencyCheck | null> {
  const date = new Date().toISOString();
  const result: DependencyCheck = { state: 'clean', date, checked: 0, findings: [], notes: [], unverified: [] };
  let touched = false;
  try {
    const details = new Map<string, Vulnerability>();
    for (const patch of patches) {
      const changes = await dependencyChanges(patch);
      if (!changes.touched) continue;
      touched = true;
      if (!online(patch.id)) { result.unverified.push(patch.name + ' : contrôle désactivé'); continue; }
      result.unverified.push(...changes.unverified);
      const accepted = new Set(allowed(patch.id));
      const add = (item: Omit<DependencyFinding, 'repo' | 'fingerprint'>, key: string, blocking = true) => {
        const finding = { ...item, repo: patch.id, fingerprint: createHash('sha256').update([item.kind, item.name, item.version, key].join('\n')).digest('hex') };
        if (!accepted.has(finding.fingerprint)) (blocking ? result.findings : result.notes).push(finding);
      };
      const installed = [...changes.installed];
      const absent = new Set<string>();
      await inParallel(changes.direct, async ({ ecosystem, file, name, spec, locked, before, lockedElsewhere }) => {
        const missing = (kind: 'missing' | 'version', detail: string) => {
          absent.add(ecosystem + name);
          add({ file, name, version: locked || spec, kind, detail }, '');
        };
        if (ecosystem === 'npm') {
          const found = await ask(fetcher, npmRegistry + name.replace('/', '%2f'), { headers: { accept: 'application/vnd.npm.install-v1+json' } });
          if (!found) return missing('missing', 'n’existe pas sur npm');
          if (!found.versions || typeof found.versions !== 'object') throw new Error('Réponse illisible du registre npm pour ' + name + '.');
          if (lockedElsewhere) return;
          const tags = found['dist-tags'] || {};
          const version = locked ? (locked in found.versions ? locked : null) : Object.hasOwn(tags, spec) ? tags[spec] : resolveRange(spec, Object.keys(found.versions), tags.latest);
          if (version === null) return missing('version', 'aucune version publiée ne correspond');
          if (version === undefined) { result.unverified.push(name + ' ' + spec + ' (version non déterminée)'); return; }
          if (!installed.some(item => item.name === name && item.version === version && item.ecosystem === 'npm')) installed.push({ ecosystem, file, name, version, before });
        } else {
          const pinned = /^==([\w.!+-]+)$/.exec(spec)?.[1];
          const found = await ask(fetcher, 'https://pypi.org/pypi/' + name + '/json');
          if (!found) return missing('missing', 'n’existe pas sur PyPI');
          if (!found.info?.version) throw new Error('Réponse illisible de PyPI pour ' + name + '.');
          if (pinned) {
            // Asked rather than compared: PyPI knows that 2.0 and 2.0.0 are the same version.
            if (!await ask(fetcher, 'https://pypi.org/pypi/' + name + '/' + encodeURIComponent(pinned) + '/json')) missing('version', 'version absente de PyPI');
          } else if (lockedElsewhere) return;
          else if (/^(?:>=?[\w.]+)?$/.test(spec)) installed.push({ ecosystem, file, name, version: found.info.version, before });
          else result.unverified.push(name + ' ' + spec + ' (version non déterminée)');
        }
      });

      const listed = installed.filter(item => !absent.has(item.ecosystem + item.name));
      result.checked += listed.length;
      // The version replaced is asked too: a flaw that was already there is not blamed on the proposal.
      const queries = listed.flatMap(item => [item.version, ...item.before].map(version => ({ item, version, current: version === item.version })));
      const answers: { ids: string[] }[] = [];
      for (let start = 0; start < queries.length; start += 500) {
        const part = queries.slice(start, start + 500);
        const answer = await ask(fetcher, 'https://api.osv.dev/v1/querybatch', { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ queries: part.map(({ item, version }) => ({ package: { name: item.name, ecosystem: item.ecosystem }, version })) }) });
        if (!Array.isArray(answer?.results) || answer.results.length !== part.length) throw new Error('Réponse illisible d’OSV.dev.');
        answers.push(...answer.results.map((entry: any) => ({ ids: (entry?.vulns || []).map((item: { id: string }) => item.id) })));
      }
      const known = new Map<Installed, Set<string>>();
      queries.forEach(({ item, current }, index) => { if (!current) known.set(item, new Set([...(known.get(item) || []), ...answers[index].ids])); });
      const suspects = queries.flatMap(({ item, current }, index) => current ? [{ item, ids: answers[index].ids }] : [])
        .filter(({ item, ids }) => ids.some(id => !known.get(item)?.has(id)));
      await inParallel([...new Set(suspects.flatMap(({ ids }) => ids))].filter(id => !details.has(id)), async id => {
        const found = await ask(fetcher, 'https://api.osv.dev/v1/vulns/' + encodeURIComponent(id));
        if (found?.id !== id) throw new Error('Réponse illisible d’OSV.dev pour ' + id + '.');
        details.set(id, found);
      });
      for (const { item, ids } of suspects) {
        for (const { id, severity, summary, items } of grouped(ids.map(id => details.get(id)!))) {
          if (items.some(entry => known.get(item)?.has(entry.id))) continue;
          const fixed = [...new Set(items.flatMap(entry => (entry.affected || []).filter(target => target.package?.name === item.name)
            .flatMap(target => (target.ranges || []).flatMap(range => (range.events || []).flatMap(event => event.fixed || [])))))].filter(version => /^\d[\w.+-]*$/.test(version));
          // An unknown severity is not assumed to be harmless.
          add({ file: item.file, name: item.name, version: item.version, kind: 'vulnerable', id,
            detail: 'faille ' + levelNames[severity] + ' · ' + summary + (fixed.length ? ' · corrigée en ' + fixed.slice(-3).join(', ') : ' · pas de version corrigée connue') }, id, !['LOW', 'MODERATE'].includes(severity));
        }
      }
    }
    if (!touched) return null;
    result.unverified = [...new Set(result.unverified)].slice(0, 100);
    if (result.findings.length) result.state = 'found';
    return result;
  } catch (error) {
    return { ...result, state: 'failed', findings: [], notes: [], error: errorMessage(error).slice(0, 300) };
  }
}

/** What a mission may check for a repository: a strictly local one never names its packages to a public service. */
export const dependencyRules = (task: Task, repo?: Partial<Repo>) => ({
  online: () => repo?.dependencyCheck !== 'off' && !(task.confidential && !task.externalSecurity),
  allowed: () => repo?.allowedDependencies || [],
});

export const describeDependencies = (findings: DependencyFinding[]) => findings.slice(0, 30)
  .map(item => item.file + ' · ' + item.name + (item.version ? ' ' + item.version : '') + ' · ' + item.detail + (item.id ? ' (' + item.id + ')' : '')).join('\n');
