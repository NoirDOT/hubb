// ════════════════════════════════════════════════════════════════════════
// graph-memory.ts — Graph-RAG Episodic Memory
// ════════════════════════════════════════════════════════════════════════
//
// In-memory episodic memory store for the orchestration layer. Each
// "episode" is a tagged trading-outcome record (regime, setup, P&L,
// lessons). Three operations:
//
//   1. storeEpisode(episode) — append a new episode with auto-derived tags
//   2. retrieveSimilarEpisodes(currentRegime, tags) — semantic similarity
//      via tag-overlap + regime-match scoring (no embeddings; from scratch)
//   3. buildContextGraph(episodes) — materialize a {nodes, edges} knowledge
//      graph linking episodes that share tags or regimes
//
// Bounded LRU cache: max 1000 episodes. When full, evicts the
// least-recently-accessed episode (access = retrieval or storage of a
// related episode — both bump recency).
//
// The similarity score blends:
//   • regime exact-match   → +2.0
//   • tag Jaccard overlap  → up to +3.0 (3 × |A∩B| / |A∪B|)
//   • outcome direction    → +0.5 if both winners or both losers
//   • recency boost        → +0.25 if the stored episode is < 14d old
//
// This is a "good-enough" stand-in for vector-RAG: in practice, episodic
// memory is small (≤1000 rows), tag overlap dominates similarity, and the
// LLM that consumes the retrieved context can absorb moderate noise.
// ════════════════════════════════════════════════════════════════════════

// ─── Public types ──────────────────────────────────────────────────────────

export interface EpisodeOutcome {
  pnl: number;
  rMultiple: number;
}

export interface EpisodeSetup {
  pair: string;
  direction: 'long' | 'short' | 'LONG' | 'SHORT' | string;
}

export interface EpisodeInput {
  regime: string;
  date?: string;
  setup: EpisodeSetup;
  outcome: EpisodeOutcome;
  lessons: string[];
  tags?: string[];
}

export interface Episode extends EpisodeInput {
  id: string;
  tags: string[];
  storedAt: string;
  lastAccessedAt: string;
}

export interface GraphNode {
  id: string;
  regime: string;
  pair: string;
  direction: string;
  pnl: number;
  rMultiple: number;
  tags: string[];
  date?: string;
}

export type GraphEdgeKind =
  | 'same_regime'
  | 'shared_tag'
  | 'same_pair'
  | 'similar_outcome';

export interface GraphEdge {
  source: string;
  target: string;
  kind: GraphEdgeKind;
  weight: number;
}

export interface ContextGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  stats: {
    nodeCount: number;
    edgeCount: number;
    avgTagsPerNode: number;
    topRegimes: { regime: string; count: number }[];
  };
}

export interface RetrieveOptions {
  /** Maximum number of episodes to return. Default 5. */
  limit?: number;
  /** Minimum similarity score to keep an episode. Default 0.5. */
  minScore?: number;
}

// ─── Constants ──────────────────────────────────────────────────────────────

const MAX_EPISODES = 1000;
const DEFAULT_LIMIT = 5;
const DEFAULT_MIN_SCORE = 0.5;
const RECENCY_BOOST_MS = 14 * 24 * 60 * 60 * 1000; // 14 days

// ─── In-memory store with LRU eviction ─────────────────────────────────────

interface StoredEpisode extends Episode {
  /** Linked-list pointers for O(1) LRU eviction. */
  __prev: string | null;
  __next: string | null;
}

const episodes = new Map<string, StoredEpisode>();
let lruHead: string | null = null; // most recently used
let lruTail: string | null = null; // least recently used

let idCounter = 0;
function generateId(): string {
  idCounter += 1;
  return `ep_${Date.now().toString(36)}_${idCounter.toString(36)}`;
}

function detachFromList(id: string): void {
  const ep = episodes.get(id);
  if (!ep) return;
  const prev = ep.__prev;
  const next = ep.__next;
  if (prev && episodes.has(prev)) episodes.get(prev)!.__next = next;
  if (next && episodes.has(next)) episodes.get(next)!.__prev = prev;
  if (lruHead === id) lruHead = next;
  if (lruTail === id) lruTail = prev;
  ep.__prev = null;
  ep.__next = null;
}

function pushFront(id: string): void {
  const ep = episodes.get(id);
  if (!ep) return;
  detachFromList(id);
  ep.__next = lruHead;
  if (lruHead && episodes.has(lruHead)) episodes.get(lruHead)!.__prev = id;
  lruHead = id;
  if (lruTail === null) lruTail = id;
}

function touch(id: string): void {
  pushFront(id);
  const ep = episodes.get(id);
  if (ep) ep.lastAccessedAt = new Date().toISOString();
}

function evictIfNeeded(): void {
  while (episodes.size > MAX_EPISODES && lruTail) {
    const tailId = lruTail;
    detachFromList(tailId);
    episodes.delete(tailId);
  }
}

// ─── Tag derivation ─────────────────────────────────────────────────────────

function lower(s: string): string {
  return (s ?? '').toString().toLowerCase().trim();
}

function normalizeTag(t: string): string {
  return lower(t).replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
}

function deriveTags(episode: EpisodeInput): string[] {
  const tags = new Set<string>();
  for (const t of episode.tags ?? []) {
    const n = normalizeTag(t);
    if (n) tags.add(n);
  }
  if (episode.regime) tags.add(`regime:${normalizeTag(episode.regime)}`);
  if (episode.setup?.pair) tags.add(`pair:${normalizeTag(episode.setup.pair)}`);
  if (episode.setup?.direction) tags.add(`dir:${lower(episode.setup.direction)}`);
  if (episode.outcome?.pnl != null)
    tags.add(episode.outcome.pnl >= 0 ? 'outcome:win' : 'outcome:loss');
  if (episode.outcome?.rMultiple != null) {
    if (episode.outcome.rMultiple >= 2) tags.add('r:big_win');
    else if (episode.outcome.rMultiple >= 1) tags.add('r:win');
    else if (episode.outcome.rMultiple <= -1) tags.add('r:big_loss');
  }
  // Lesson keywords — first 3 chars of each lesson's most distinctive word.
  for (const l of episode.lessons ?? []) {
    const words = lower(l).split(/\W+/).filter((w) => w.length >= 4);
    for (const w of words.slice(0, 3)) tags.add(`kw:${w}`);
  }
  return Array.from(tags);
}

// ─── Similarity scoring ────────────────────────────────────────────────────

function jaccard(a: string[], b: string[]): number {
  if (a.length === 0 && b.length === 0) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let intersection = 0;
  for (const x of setA) if (setB.has(x)) intersection++;
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function scoreEpisode(
  candidate: StoredEpisode,
  currentRegime: string,
  queryTags: string[],
  now: number,
): number {
  let score = 0;
  // Regime exact match.
  if (lower(candidate.regime) === lower(currentRegime) && lower(currentRegime) !== '') {
    score += 2.0;
  } else if (lower(candidate.regime).includes(lower(currentRegime)) && lower(currentRegime) !== '') {
    score += 1.0;
  }
  // Tag overlap (Jaccard × 3).
  score += 3.0 * jaccard(candidate.tags, queryTags);
  // Outcome direction agreement (caller's query tags imply direction).
  const wantsWin = queryTags.some((t) => t.startsWith('outcome:win'));
  const wantsLoss = queryTags.some((t) => t.startsWith('outcome:loss'));
  const isWin = candidate.outcome.pnl >= 0;
  if ((wantsWin && isWin) || (wantsLoss && !isWin)) score += 0.5;
  // Recency boost.
  const storedAt = candidate.storedAt ? Date.parse(candidate.storedAt) : 0;
  if (storedAt > 0 && now - storedAt <= RECENCY_BOOST_MS) score += 0.25;
  return score;
}

// ─── Public API ────────────────────────────────────────────────────────────

/**
 * Store a new episode. Auto-derives tags (regime, pair, direction, outcome,
 * lesson keywords) and appends the user-supplied tags. Returns the stored
 * episode (with the assigned id).
 */
export function storeEpisode(episode: EpisodeInput): Episode {
  if (!episode || typeof episode !== 'object') {
    throw new Error('storeEpisode: episode is required');
  }
  if (!episode.regime || typeof episode.regime !== 'string') {
    throw new Error('storeEpisode: episode.regime is required (string)');
  }
  if (!episode.setup || typeof episode.setup !== 'object') {
    throw new Error('storeEpisode: episode.setup is required');
  }
  if (!episode.outcome || typeof episode.outcome !== 'object') {
    throw new Error('storeEpisode: episode.outcome is required');
  }

  const id = generateId();
  const nowIso = new Date().toISOString();
  const tags = deriveTags(episode);
  const stored: StoredEpisode = {
    ...episode,
    id,
    tags,
    storedAt: episode.date ?? nowIso,
    lastAccessedAt: nowIso,
    __prev: null,
    __next: null,
  };

  episodes.set(id, stored);
  pushFront(id);
  evictIfNeeded();

  // Return a clean copy without the LRU bookkeeping fields.
  const { __prev, __next, ...clean } = stored;
  return clean;
}

/**
 * Retrieve episodes semantically similar to the current regime + tag set.
 *
 * Scoring: regime exact match (2.0) + tag Jaccard overlap × 3.0 + outcome
 * direction agreement (0.5) + recency boost (0.25 for episodes < 14d old).
 *
 * The query tags are normalized via the same `deriveTags` pipeline, so a
 * caller can pass either the same shape as EpisodeInput.tags or
 * pre-normalized tags. Episodes whose score is below `minScore` are filtered
 * out; the top `limit` are returned.
 *
 * Each retrieval bumps the episode's recency in the LRU list.
 */
export function retrieveSimilarEpisodes(
  currentRegime: string,
  tags: string[],
  options: RetrieveOptions = {},
): Episode[] {
  const limit = Math.max(1, options.limit ?? DEFAULT_LIMIT);
  const minScore = options.minScore ?? DEFAULT_MIN_SCORE;
  const now = Date.now();

  const normalizedQueryTags = (tags ?? [])
    .map(normalizeTag)
    .filter((t) => t.length > 0);

  const scored: { ep: StoredEpisode; score: number }[] = [];
  for (const ep of episodes.values()) {
    const score = scoreEpisode(ep, currentRegime, normalizedQueryTags, now);
    if (score >= minScore) scored.push({ ep, score });
  }
  scored.sort((a, b) => b.score - a.score);

  const top = scored.slice(0, limit);
  for (const { ep } of top) touch(ep.id);

  return top.map(({ ep }) => {
    const { __prev, __next, ...clean } = ep;
    return clean;
  });
}

/**
 * Build a knowledge graph linking episodes by shared tags, regime, pair, or
 * similar outcome. Edge weight is the number of shared attributes (1–4).
 */
export function buildContextGraph(eps: Episode[]): ContextGraph {
  const nodes: GraphNode[] = eps.map((ep) => ({
    id: ep.id,
    regime: ep.regime,
    pair: ep.setup?.pair ?? '',
    direction: String(ep.setup?.direction ?? ''),
    pnl: ep.outcome?.pnl ?? 0,
    rMultiple: ep.outcome?.rMultiple ?? 0,
    tags: ep.tags ?? [],
    date: ep.date,
  }));

  const edges: GraphEdge[] = [];
  const seen = new Set<string>();

  function edgeKey(a: string, b: string, kind: GraphEdgeKind): string {
    return a < b ? `${a}|${b}|${kind}` : `${b}|${a}|${kind}`;
  }
  function addEdge(a: string, b: string, kind: GraphEdgeKind, weight: number) {
    if (a === b) return;
    const key = edgeKey(a, b, kind);
    if (seen.has(key)) return;
    seen.add(key);
    edges.push({ source: a, target: b, kind, weight });
  }

  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i];
      const b = nodes[j];
      let weight = 0;
      if (lower(a.regime) === lower(b.regime) && lower(a.regime) !== '') {
        addEdge(a.id, b.id, 'same_regime', 1);
        weight += 1;
      }
      if (a.pair && lower(a.pair) === lower(b.pair)) {
        addEdge(a.id, b.id, 'same_pair', 1);
        weight += 1;
      }
      const tagIntersect = a.tags.filter((t) => b.tags.includes(t)).length;
      if (tagIntersect > 0) {
        addEdge(a.id, b.id, 'shared_tag', tagIntersect);
        weight += tagIntersect;
      }
      const aWin = a.pnl >= 0;
      const bWin = b.pnl >= 0;
      if (aWin === bWin) {
        addEdge(a.id, b.id, 'similar_outcome', 1);
        weight += 1;
      }
      // Suppress unused var lint — weight is reserved for future use.
      void weight;
    }
  }

  const regimeCounts = new Map<string, number>();
  for (const n of nodes) {
    const r = lower(n.regime) || 'unknown';
    regimeCounts.set(r, (regimeCounts.get(r) ?? 0) + 1);
  }
  const topRegimes = Array.from(regimeCounts.entries())
    .map(([regime, count]) => ({ regime, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);

  const totalTags = nodes.reduce((s, n) => s + n.tags.length, 0);

  return {
    nodes,
    edges,
    stats: {
      nodeCount: nodes.length,
      edgeCount: edges.length,
      avgTagsPerNode: nodes.length === 0 ? 0 : Math.round((totalTags / nodes.length) * 100) / 100,
      topRegimes,
    },
  };
}

// ─── Introspection helpers (for the API route's GET) ───────────────────────

export function getEpisodeCount(): number {
  return episodes.size;
}

export function getAllEpisodes(): Episode[] {
  return Array.from(episodes.values()).map((ep) => {
    const { __prev, __next, ...clean } = ep;
    return clean;
  });
}

export function clearAllEpisodes(): number {
  const n = episodes.size;
  episodes.clear();
  lruHead = null;
  lruTail = null;
  return n;
}

/**
 * Build and return the full context graph over the entire in-memory store.
 * Used by GET /api/orchestration/graph-memory to render the dashboard.
 */
export function getCurrentContextGraph(): ContextGraph {
  return buildContextGraph(getAllEpisodes());
}
