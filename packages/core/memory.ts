import { createHash } from 'node:crypto';
import { posix } from 'node:path';

type Kind = 'notes' | 'leçons' | 'journal';
type FileRef = string | { path: string; repo?: string };
type RepoRef = { id: string; name: string };
interface TextEntry { text: string; repo?: string; files?: string[]; /** Requested files reached through the missions of a lesson. */ linked?: string[] }
/** Why a lesson was put first: its file, a mission on that file, or the folder. */
export interface PathLink { relation: 'file' | 'mission' | 'folder'; path: string }
interface Document extends TextEntry { kind: Kind; position: number; matched?: boolean }
interface ContextOptions {
  notes: string;
  lessons: TextEntry[];
  journal: TextEntry[];
  repos?: RepoRef[];
  brief?: string;
  files?: FileRef[];
  /** Characters of the lessons' share already used by past review remarks. */
  reserved?: number;
}
type Store = ReturnType<typeof import('../database/storage.js').openStateStore>;

const embeddingBatchSize = 16;
export const lessonBudget = 8_000;

function noteChunks(notes: string) {
  const chunks = [];
  let heading = '';
  let chunk = '';
  for (const line of notes.split('\n')) {
    if (/^#{1,6}\s/.test(line)) {
      if (chunk.trim()) chunks.push(chunk.trim());
      heading = line;
      chunk = '';
    }
    for (let offset = 0; offset < Math.max(line.length, 1); offset += 1000) {
      const part = line.slice(offset, offset + 1000);
      if (chunk.length + part.length > 1200) {
        chunks.push(chunk.trim());
        chunk = heading && heading !== part ? heading.slice(0, 150) + '\n' : '';
      }
      chunk += part + '\n';
    }
  }
  if (chunk.trim()) chunks.push(chunk.trim());
  return chunks;
}

const terms = (text: unknown) => String(text ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [];
const stopWords = new Set('avec dans pour cette comme selon entre ces des les une par sur qui ses son leurs notre votre aux the and for from with that this est plus sont faire'.split(' '));

// Full-text query of a mission: the words of its brief, files and repositories.
export function searchQuery(brief: string, repos: RepoRef[] = [], files: FileRef[] = []) {
  const paths = files.map(file => posix.normalize(typeof file === 'string' ? file : file.path));
  const keywords = [...new Set(terms([...paths, ...repos.map(repo => repo.name), brief].join(' ')).filter(term => !stopWords.has(term)))].slice(0, 48);
  return { keywords, query: keywords.map(term => '"' + term + '"').join(' OR ') };
}

function unitVector(vector: unknown): number[] | null {
  if (!Array.isArray(vector) || !vector.every(Number.isFinite)) return null;
  const norm = Math.hypot(...vector);
  return norm > 0 && Number.isFinite(norm) ? vector.map(value => value / norm) : null;
}

export function createMemory(store: Store, { embedModel = process.env.LOCAL_AI_TEAM_EMBED_MODEL?.trim() } = {}) {
  const indexed = new Map<string, string | undefined>();
  const pendingEmbeddings = new Map<string, AbortController>();
  // Batch size per project, reduced when Ollama is too slow to finish even one batch.
  const batchSizes = new Map<string, number>();

  function clear(project: string) {
    pendingEmbeddings.get(project)?.abort();
    pendingEmbeddings.delete(project);
    store.clearEmbeddings?.(project);
    store.replaceMemory(project, []);
    indexed.delete(project);
  }

  async function semanticScores(project: string, brief: string, documents: Document[]) {
    if (!embedModel || !brief.trim() || !documents.length) return null;
    const controller = new AbortController();
    const batchSize = batchSizes.get(project) || embeddingBatchSize;
    let timeout;
    let saved = 0;
    try {
      const entries = new Map<string, { kind: Kind; hash: string; text: string; vector: number[] | null }>();
      const keys = documents.map(({ kind, text }) => {
        const hash = createHash('sha256').update(text).digest('hex');
        const key = kind + ':' + hash;
        if (!entries.has(key)) {
          const cached = store.readEmbedding(project, kind, hash, embedModel);
          entries.set(key, { kind, hash, text, vector: cached ? unitVector(JSON.parse(String(cached))) : null });
        }
        return key;
      });
      const missing = [...entries.values()].filter(entry => !entry.vector);
      // Only searches that need to fill the document cache compete for this lock.
      if (missing.length) {
        if (pendingEmbeddings.has(project)) return null;
        pendingEmbeddings.set(project, controller);
      }
      timeout = AbortSignal.timeout(5000);
      const signal = AbortSignal.any([controller.signal, timeout]);
      let query: number[] | null | undefined;
      for (let offset = 0; offset < Math.max(1, missing.length); offset += batchSize) {
        const batch = missing.slice(offset, offset + batchSize);
        const includeQuery = offset === 0;
        const input = [...(includeQuery ? [brief] : []), ...batch.map(entry => entry.text)];
        const response = await fetch('http://127.0.0.1:11434/api/embed', {
          method: 'POST', redirect: 'error', signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: embedModel, input }),
        });
        if (!response.ok) return null;
        const payload =  ((await response.json()) as { embeddings?: unknown });
        const embeddings = payload?.embeddings;
        signal.throwIfAborted();
        if (!Array.isArray(embeddings) || embeddings.length !== input.length) return null;
        const vectors = embeddings.map(unitVector);
        if (includeQuery) query = vectors.shift();
        const dimensions = query?.length;
        if (!dimensions || vectors.some(vector => vector?.length !== dimensions)) return null;
        const ready = batch.map((entry, index) => {
          const vector = vectors[index];
          if (!vector) throw new Error('Vecteur manquant');
          entry.vector = vector;
          return { ...entry, vector };
        });
        if (ready.length) store.saveEmbeddings(project, embedModel, ready);
        saved += batch.length;
      }
      if (!query) return null;
      const scores = new Map<Document, number>();
      for (const [index, item] of documents.entries()) {
        const vector = entries.get(keys[index])?.vector;
        if (!vector || vector.length !== query.length) return null;
        scores.set(item, query.reduce((sum, value, i) => sum + value * vector[i], 0));
      }
      return scores;
    } catch {
      // Without this, the next search would send the same batch and time out again.
      if (timeout?.aborted && pendingEmbeddings.get(project) === controller && !saved) {
        batchSizes.set(project, Math.max(1, Math.floor(batchSize / 2)));
      }
      return null;
    } finally {
      if (pendingEmbeddings.get(project) === controller) pendingEmbeddings.delete(project);
    }
  }

  async function context(project: string, { notes, lessons, journal, repos = [], brief = '', files = [], reserved = 0 }: ContextOptions) {
    const documents: Document[] = [
      ...noteChunks(notes).map((text, position) => ({ kind: 'notes' as const, position, text })),
      ...lessons.map((item, position) => ({ kind: 'leçons' as const, position, repo: item.repo, text: item.text, files: item.files, linked: item.linked })),
      ...journal.map((item, position) => ({ kind: 'journal' as const, position, repo: item.repo, text: item.text })),
    ];
    const snapshot = store.searchMemory ? JSON.stringify(documents, (key, value) => key === 'linked' ? undefined : value) : undefined;
    if (store.searchMemory && indexed.get(project) !== snapshot) {
      store.replaceMemory(project, documents);
      indexed.set(project, snapshot);
    }
    const repoIds = repos.map(repo => repo.id);
    const targets = files.map(file => {
      const { path, repo } = typeof file === 'string' ? { path: file, repo: undefined } : file;
      return { path: posix.normalize(path), repo };
    });
    const { keywords, query } = searchQuery(brief, repos, files);
    const keywordsSet = new Set(keywords);
    const fallback = documents.filter(item => !item.repo || repoIds.includes(item.repo));
    const picks: Record<Kind, { position: number; matched: boolean; text: string; link?: PathLink }[]> = { notes: [], leçons: [], journal: [] };
    // Capture lexical results before awaiting Ollama, since another search can rebuild the index.
    function lexicalRanking(kind: Kind): Document[] {
      return !query ? [] : store.searchMemory ? store.searchMemory(project, repoIds, kind, query)
        .map(row => ({ kind, position: Number(row.position), text: String(row.text) })) : fallback
        .filter(item => item.kind === kind)
        .map(item => ({ ...item, matches: new Set(terms(item.text).filter(term => keywordsSet.has(term))).size }))
        .filter(item => item.matches)
        .sort((a, b) => b.matches - a.matches || a.position - b.position);
    }
    const lexical = { notes: lexicalRanking('notes'), leçons: lexicalRanking('leçons'), journal: lexicalRanking('journal') };
    const semantic = embedModel ? await semanticScores(project, String(brief ?? ''), fallback) : null;
    function select(kind: Kind, count: number, budget: number) {
      const eligible = fallback.filter(item => item.kind === kind);
      let ranked = lexical[kind];
      if (semantic) {
        // Reciprocal rank gives FTS5 and word matching the same scale. A cosine
        // cutoff lets unrelated documents continue to fill context by recency.
        const lexicalScores = new Map<number, number>(ranked.map((item, index) => [Number(item.position), 1 / (index + 1)]));
        ranked = eligible.map(item => {
          const cosine = semantic.get(item) ?? 0;
          const score = (lexicalScores.get(item.position) || 0) + (cosine >= 0.5 ? cosine : 0);
          return { ...item, score };
        }).filter(item => item.score > 0).sort((a, b) => b.score - a.score || a.position - b.position);
      }
      const candidates = [...ranked.map(item => ({ ...item, matched: true })), ...eligible];
      const pathRanks = new Map<number, PathLink & { rank: number }>();
      if (kind === 'leçons' && targets.length) {
        for (const item of eligible) {
          if (!item.files?.length && !item.linked?.length) continue;
          const paths = targets.filter(target => !item.repo || !target.repo || item.repo === target.repo);
          const exact = paths.find(target => item.files?.includes(target.path));
          const mission = item.linked?.[0];
          const sameDirectory = paths.find(target =>
            // The root is not a meaningful folder: every root file would match every other.
            posix.dirname(target.path) !== '.' && item.files?.some(file => posix.dirname(file) === posix.dirname(target.path)));
          if (exact) pathRanks.set(item.position, { rank: 3, relation: 'file', path: exact.path });
          else if (mission) pathRanks.set(item.position, { rank: 2, relation: 'mission', path: mission });
          else if (sameDirectory) pathRanks.set(item.position, { rank: 1, relation: 'folder', path: sameDirectory.path });
        }
        // Keep the existing ranking within each path priority.
        candidates.sort((a, b) => (pathRanks.get(Number(b.position))?.rank || 0) - (pathRanks.get(Number(a.position))?.rank || 0));
      }
      const result = [];
      const used = new Set();
      for (const { position, text, matched } of candidates) {
        if (used.has(position)) continue;
        used.add(position);
        if (result.length >= count || budget <= 0) break;
        const excerpt = text.length <= budget ? text : text.slice(0, budget - 1) + '…';
        result.push(excerpt);
        const link = pathRanks.get(Number(position));
        picks[kind].push({ position: Number(position), matched: Boolean(matched || link), text,
          ...(link ? { link: { relation: link.relation, path: link.path } } : {}) });
        budget -= excerpt.length + 2;
      }
      return result;
    }
    const result = {
      notes: select('notes', 40, 16_000).join('\n\n'),
      leçons: select('leçons', 40, lessonBudget - reserved),
      journal: select('journal', 25, 7_000),
    };
    // What was selected and why, for the mission history. Not enumerable, so prompts never include it.
    return Object.defineProperty(result, 'picks', { value: picks }) as typeof result & { picks: typeof picks };
  }

  return { context, clear };
}
