import { createHash } from 'node:crypto';

function noteChunks(notes) {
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

const terms = text => String(text ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [];
const stopWords = new Set('avec dans pour cette comme selon entre ces des les une par sur qui ses son leurs notre votre aux the and for from with that this est plus sont faire'.split(' '));

function unitVector(vector) {
  if (!Array.isArray(vector) || !vector.every(Number.isFinite)) return null;
  const norm = Math.hypot(...vector);
  return norm > 0 && Number.isFinite(norm) ? vector.map(value => value / norm) : null;
}

export function createMemory(store, { embedModel = process.env.LOCAL_AI_TEAM_EMBED_MODEL?.trim() } = {}) {
  const indexed = new Map();
  const pendingEmbeddings = new Map();

  function clear(project) {
    for (const controller of pendingEmbeddings.get(project) || []) controller.abort();
    store.clearEmbeddings?.(project);
    store.replaceMemory(project, []);
    indexed.delete(project);
  }

  async function semanticScores(project, brief, documents) {
    if (!embedModel || !brief.trim() || !documents.length) return null;
    const controller = new AbortController();
    const pending = pendingEmbeddings.get(project) || new Set();
    pending.add(controller);
    pendingEmbeddings.set(project, pending);
    try {
      const entries = new Map();
      const keys = documents.map(({ kind, text }) => {
        const hash = createHash('sha256').update(text).digest('hex');
        const key = kind + ':' + hash;
        if (!entries.has(key)) {
          const cached = store.readEmbedding(project, kind, hash, embedModel);
          entries.set(key, { kind, hash, text, vector: cached ? unitVector(JSON.parse(cached)) : null });
        }
        return key;
      });
      const missing = [...entries.values()].filter(entry => !entry.vector);
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]);
      const response = await fetch('http://127.0.0.1:11434/api/embed', {
        method: 'POST', redirect: 'error', signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: embedModel, input: [brief, ...missing.map(entry => entry.text)] }),
      });
      if (!response.ok) return null;
      const payload = /** @type {{ embeddings?: unknown }} */ (await response.json());
      const embeddings = payload?.embeddings;
      signal.throwIfAborted();
      if (!Array.isArray(embeddings) || embeddings.length !== missing.length + 1) return null;
      const [query, ...vectors] = embeddings.map(unitVector);
      if (!query || vectors.some(vector => vector?.length !== query.length)) return null;
      missing.forEach((entry, index) => { entry.vector = vectors[index]; });
      if ([...entries.values()].some(entry => entry.vector.length !== query.length)) return null;
      if (missing.length) store.saveEmbeddings(project, embedModel, missing);
      return new Map(documents.map((item, index) => {
        const vector = entries.get(keys[index]).vector;
        const cosine = query.reduce((sum, value, i) => sum + value * vector[i], 0);
        return [item, cosine];
      }));
    } catch {
      return null;
    } finally {
      pending.delete(controller);
      if (!pending.size) pendingEmbeddings.delete(project);
    }
  }

  async function context(project, { notes, lessons, journal, repos = [], brief = '', files = [] }) {
    const documents = [
      ...noteChunks(notes).map((text, position) => ({ kind: 'notes', position, text })),
      ...lessons.map((item, position) => ({ kind: 'leçons', position, repo: item.repo, text: item.text })),
      ...journal.map((item, position) => ({ kind: 'journal', position, repo: item.repo, text: item.text })),
    ];
    const snapshot = store.searchMemory ? JSON.stringify(documents) : undefined;
    if (store.searchMemory && indexed.get(project) !== snapshot) {
      store.replaceMemory(project, documents);
      indexed.set(project, snapshot);
    }
    const repoIds = repos.map(repo => repo.id);
    const keywords = [...new Set(terms([...files, ...repos.map(repo => repo.name), brief].join(' ')).filter(term => !stopWords.has(term)))].slice(0, 48);
    const query = keywords.map(term => '"' + term + '"').join(' OR ');
    const keywordsSet = new Set(keywords);
    const fallback = documents.filter(item => !item.repo || repoIds.includes(item.repo));
    const picks = { notes: [], leçons: [], journal: [] };
    // Capture lexical results before awaiting Ollama, since another search can rebuild the index.
    function lexicalRanking(kind) {
      return !query ? [] : store.searchMemory ? store.searchMemory(project, repoIds, kind, query) : fallback
        .filter(item => item.kind === kind)
        .map(item => ({ ...item, matches: new Set(terms(item.text).filter(term => keywordsSet.has(term))).size }))
        .filter(item => item.matches)
        .sort((a, b) => b.matches - a.matches || a.position - b.position);
    }
    const lexical = { notes: lexicalRanking('notes'), leçons: lexicalRanking('leçons'), journal: lexicalRanking('journal') };
    const semantic = embedModel ? await semanticScores(project, String(brief ?? ''), fallback) : null;
    function select(kind, count, budget) {
      const eligible = fallback.filter(item => item.kind === kind);
      let ranked = lexical[kind];
      if (semantic) {
        // Reciprocal rank gives FTS5 and word matching the same scale. A cosine
        // cutoff lets unrelated documents continue to fill context by recency.
        const lexicalScores = new Map(ranked.map((item, index) => [Number(item.position), 1 / (index + 1)]));
        ranked = eligible.map(item => {
          const cosine = semantic.get(item);
          const score = (lexicalScores.get(item.position) || 0) + (cosine >= 0.5 ? cosine : 0);
          return { ...item, score };
        }).filter(item => item.score > 0).sort((a, b) => b.score - a.score || a.position - b.position);
      }
      const candidates = [...ranked.map(item => ({ ...item, matched: true })), ...eligible];
      const result = [];
      const used = new Set();
      for (const { position, text, matched } of candidates) {
        if (used.has(position)) continue;
        used.add(position);
        if (result.length >= count || budget <= 0) break;
        const excerpt = text.length <= budget ? text : text.slice(0, budget - 1) + '…';
        result.push(excerpt);
        picks[kind].push({ position: Number(position), matched: Boolean(matched), text });
        budget -= excerpt.length + 2;
      }
      return result;
    }
    const result = {
      notes: select('notes', 40, 16_000).join('\n\n'),
      leçons: select('leçons', 40, 8_000),
      journal: select('journal', 25, 7_000),
    };
    // What was selected and why, for the mission history. Not enumerable, so prompts never include it.
    Object.defineProperty(result, 'picks', { value: picks });
    return result;
  }

  return { context, clear };
}
