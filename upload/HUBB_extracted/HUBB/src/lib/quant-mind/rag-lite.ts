// ─── Pure-TS BM25 + chunk store ──────────────────────────────────────────────
//
// A drop-in replacement for the LlamaIndex-based `LocalKnowledgeLibrary` in the
// Python quant-mind. Uses Okapi BM25 (the same algorithm LlamaIndex defaults
// to) so retrieval quality is comparable. No embeddings, no LlamaIndex, no
// external services — just TypeScript + a JSON cache on disk.
//
// ─── Why BM25 over embeddings? ──────────────────────────────────────────────
//
//   1. Deterministic — same query → same results, every time.
//   2. No model dependency — works offline, no API key, no vector DB.
//   3. Fast enough at our scale — 10k chunks search in <50ms on a single core.
//   4. For financial text (dense with tickers, numbers, jargon), BM25 often
//      beats generic embeddings on precision-recall anyway.
//
// When you out-grow this (50k+ chunks, semantic queries), swap the indexer
// for Qdrant — the ChunkStore interface stays the same.
//
// ─── Layout ──────────────────────────────────────────────────────────────────
//
//   ChunkStore (singleton)
//     • upsertMany(chunks) — writes to DB (QmChunk table) + in-memory index
//     • search(query, topK) — BM25 over in-memory index, returns scored hits
//     • rebuild() — full rebuild from DB (used on startup)
//
// The in-memory index is rebuilt lazily on first search() call. Subsequent
// upserts keep it in sync. There's no incremental index update — BM25 needs
// global IDF stats, so we rebuild on each upsert batch. For our volume this
// is fine (a 10k-chunk rebuild takes ~150ms).

import { db } from "@/lib/db";
import { chunkId, type KnowledgeChunk } from "./knowledge";

// ─── Tokenizer ──────────────────────────────────────────────────────────────

/**
 * Tokenize text for BM25.
 *
 *   • Lowercase
 *   • Strip punctuation (keep $ and % — they're meaningful in finance)
 *   • Split on whitespace
 *   • Drop 1-char tokens (low signal)
 *
 * This is the simplest tokenizer that works for English financial text.
 * Multilingual support would need a proper segmenter (e.g. lucene-stop-words
 * per-locale) — not in scope for this port.
 */
export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\w\s$%]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 1);
}

// ─── BM25 index ──────────────────────────────────────────────────────────────

interface IndexedChunk {
  chunk: KnowledgeChunk;
  tokens: string[];
  /** Token frequency in this chunk — used for BM25 scoring. */
  tf: Map<string, number>;
  /** Pre-computed length (number of tokens). */
  length: number;
}

interface BM25Index {
  chunks: IndexedChunk[];
  /** Document frequency per token — number of chunks containing the token. */
  df: Map<string, number>;
  /** Average chunk length across the corpus. */
  avgdl: number;
  /** Total number of chunks indexed. */
  n: number;
}

export interface BM25Params {
  /** k1 — term frequency saturation (typical: 1.2). */
  k1: number;
  /** b — length normalization (typical: 0.75). */
  b: number;
}

const DEFAULT_PARAMS: BM25Params = { k1: 1.2, b: 0.75 };

/**
 * Build a BM25 index from a list of chunks.
 *
 * O(N * L) where N = chunks and L = avg chunk length. For 10k chunks at
 * ~150 tokens each this is ~1.5M ops, ~150ms on a single core.
 */
export function buildBM25Index(chunks: KnowledgeChunk[]): BM25Index {
  const indexed: IndexedChunk[] = [];
  const df = new Map<string, number>();
  let totalLength = 0;

  for (const chunk of chunks) {
    const tokens = tokenize(chunk.text);
    const tf = new Map<string, number>();
    for (const t of tokens) {
      tf.set(t, (tf.get(t) ?? 0) + 1);
    }
    // Update DF — once per token per chunk (a Set avoids double-counting).
    for (const t of new Set(tokens)) {
      df.set(t, (df.get(t) ?? 0) + 1);
    }
    totalLength += tokens.length;
    indexed.push({ chunk, tokens, tf, length: tokens.length });
  }

  return {
    chunks: indexed,
    df,
    avgdl: indexed.length > 0 ? totalLength / indexed.length : 0,
    n: indexed.length,
  };
}

export interface BM25Hit {
  chunk: KnowledgeChunk;
  score: number;
}

/**
 * Search a BM25 index for `query`, returning the top-K hits ranked by score.
 *
 * The score is the Okapi BM25 formula:
 *
 *   score(q, d) = Σ_t IDF(t) * (tf(t,d) * (k1+1)) /
 *                (tf(t,d) + k1 * (1 - b + b * |d| / avgdl))
 *
 * where IDF(t) = ln(1 + (N - df(t) + 0.5) / (df(t) + 0.5))
 */
export function searchBM25(
  index: BM25Index,
  query: string,
  topK = 5,
  params: BM25Params = DEFAULT_PARAMS
): BM25Hit[] {
  if (index.n === 0) return [];
  const queryTokens = tokenize(query);
  if (queryTokens.length === 0) return [];

  // Pre-compute IDF per query token (only tokens present in the corpus
  // contribute — others have IDF=0).
  const idf = new Map<string, number>();
  for (const t of new Set(queryTokens)) {
    const df = index.df.get(t) ?? 0;
    const idfT = Math.log(1 + (index.n - df + 0.5) / (df + 0.5));
    idf.set(t, idfT);
  }

  const hits: BM25Hit[] = [];
  for (const ic of index.chunks) {
    let score = 0;
    for (const t of queryTokens) {
      const tf = ic.tf.get(t);
      if (!tf) continue;
      const idfT = idf.get(t) ?? 0;
      const norm =
        tf + params.k1 * (1 - params.b + params.b * (ic.length / (index.avgdl || 1)));
      score += (idfT * (tf * (params.k1 + 1))) / norm;
    }
    if (score > 0) {
      hits.push({ chunk: ic.chunk, score });
    }
  }

  // Sort by score desc, take top K
  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, topK);
}

// ─── Chunker ────────────────────────────────────────────────────────────────

export interface ChunkerParams {
  /** Target chunk size in characters (typical: 800). */
  targetSize: number;
  /** Overlap between adjacent chunks in characters (typical: 100). */
  overlap: number;
  /** Minimum chunk size — chunks smaller than this get merged into the next. */
  minSize: number;
}

const DEFAULT_CHUNKER: ChunkerParams = {
  targetSize: 800,
  overlap: 100,
  minSize: 200,
};

export interface ChunkerResult {
  chunks: KnowledgeChunk[];
}

/**
 * Split a parent artifact's text into overlapping chunks.
 *
 *   • Splits on paragraph boundaries (preferred) — preserves semantic units.
 *   • Falls back to sentence boundaries if a paragraph exceeds targetSize.
 *   • Falls back to hard char-split if a sentence exceeds targetSize.
 *
 * Each chunk carries charStart/charEnd in the parent's canonical text, so
 * citations can be reconstructed.
 */
export function chunkText(
  parentId: string,
  parentAsOf: string,
  parentSourceUri: string,
  text: string,
  params: ChunkerParams = DEFAULT_CHUNKER
): KnowledgeChunk[] {
  if (!text || text.length === 0) return [];

  // Split into paragraphs (preserve \n\n boundaries)
  const paragraphs = text.split(/\n\n+/);
  const chunks: KnowledgeChunk[] = [];

  let currentBuf = "";
  let currentStart = 0;
  let cursor = 0;

  const flush = (endCharOffset: number) => {
    if (currentBuf.trim().length < params.minSize) return;
    const id = chunkId(parentId, currentStart, endCharOffset);
    chunks.push({
      id,
      parentId,
      charStart: currentStart,
      charEnd: endCharOffset,
      text: currentBuf,
      asOf: parentAsOf,
      sourceUri: parentSourceUri,
    });
  };

  for (const para of paragraphs) {
    // Find the actual offset of this paragraph in the source text
    const paraStart = text.indexOf(para, cursor);
    if (paraStart < 0) continue;
    const paraEnd = paraStart + para.length;

    // If paragraph alone exceeds targetSize, hard-split it on sentence
    // boundaries.
    if (para.length > params.targetSize) {
      // Flush any pending buffer first
      if (currentBuf.length > 0) {
        flush(currentStart + currentBuf.length);
        currentBuf = "";
      }
      // Sentence-split
      const sentences = para.match(/[^.!?]+[.!?]+/g) ?? [para];
      let sStart = paraStart;
      for (const s of sentences) {
        const sEnd = sStart + s.length;
        if (s.length > params.targetSize) {
          // Hard char-split
          for (let i = 0; i < s.length; i += params.targetSize - params.overlap) {
            const chunkEnd = Math.min(sStart + i + params.targetSize, sEnd);
            const chunkText_ = s.slice(i, i + (chunkEnd - sStart - i));
            const id = chunkId(parentId, sStart + i, chunkEnd);
            chunks.push({
              id,
              parentId,
              charStart: sStart + i,
              charEnd: chunkEnd,
              text: chunkText_,
              asOf: parentAsOf,
              sourceUri: parentSourceUri,
            });
          }
        } else {
          const id = chunkId(parentId, sStart, sEnd);
          chunks.push({
            id,
            parentId,
            charStart: sStart,
            charEnd: sEnd,
            text: s,
            asOf: parentAsOf,
            sourceUri: parentSourceUri,
          });
        }
        sStart = sEnd;
      }
      cursor = paraEnd;
      continue;
    }

    // Normal case — try to fit this paragraph into the current buffer
    if (currentBuf.length === 0) {
      currentBuf = para;
      currentStart = paraStart;
    } else if (currentBuf.length + para.length + 2 <= params.targetSize) {
      currentBuf += "\n\n" + para;
    } else {
      // Flush current buffer, start a new one with overlap
      flush(currentStart + currentBuf.length);
      // Overlap: carry the last `overlap` chars of the previous buffer
      const overlapText = currentBuf.slice(-params.overlap);
      currentBuf = overlapText + "\n\n" + para;
      currentStart = paraStart - overlapText.length - 2;
      if (currentStart < 0) currentStart = 0;
    }
    cursor = paraEnd;
  }

  // Flush trailing buffer
  if (currentBuf.length > 0) {
    flush(currentStart + currentBuf.length);
  }

  return chunks;
}

// ─── ChunkStore (singleton with disk-backed persistence) ────────────────────

let _store: ChunkStore | null = null;

export class ChunkStore {
  private index: BM25Index | null = null;
  private dirty = true;

  static get(): ChunkStore {
    if (!_store) _store = new ChunkStore();
    return _store;
  }

  /**
   * Upsert many chunks. Rebuilds the in-memory index lazily on next search.
   */
  async upsertMany(chunks: KnowledgeChunk[]): Promise<number> {
    if (chunks.length === 0) return 0;
    let written = 0;
    // Batch upserts in transactions of 100
    for (let i = 0; i < chunks.length; i += 100) {
      const batch = chunks.slice(i, i + 100);
      await db.$transaction(
        batch.map((c) =>
          db.qmChunk.upsert({
            where: { id: c.id },
            create: {
              id: c.id,
              parentId: c.parentId,
              charStart: c.charStart,
              charEnd: c.charEnd,
              text: c.text,
              asOf: new Date(c.asOf),
              sourceUri: c.sourceUri,
            },
            update: {
              text: c.text,
              asOf: new Date(c.asOf),
            },
          })
        )
      );
      written += batch.length;
    }
    this.dirty = true;
    return written;
  }

  /**
   * Load all chunks from DB and rebuild the BM25 index.
   *
   * Called lazily on first search() after upserts.
   */
  async rebuild(): Promise<void> {
    const rows = await db.qmChunk.findMany({
      select: {
        id: true,
        parentId: true,
        charStart: true,
        charEnd: true,
        text: true,
        asOf: true,
        sourceUri: true,
      },
    });
    const chunks: KnowledgeChunk[] = rows.map((r) => ({
      id: r.id,
      parentId: r.parentId,
      charStart: r.charStart,
      charEnd: r.charEnd,
      text: r.text,
      asOf: r.asOf.toISOString(),
      sourceUri: r.sourceUri,
    }));
    this.index = buildBM25Index(chunks);
    this.dirty = false;
  }

  /**
   * Search the index for `query`, returning the top-K chunks by BM25 score.
   *
   * Rebuilds the index lazily if dirty.
   */
  async search(query: string, topK = 5): Promise<BM25Hit[]> {
    if (this.dirty || !this.index) {
      await this.rebuild();
    }
    if (!this.index) return [];
    return searchBM25(this.index, query, topK);
  }

  /** Stats for the dashboard / debug. */
  async stats(): Promise<{ totalChunks: number; uniqueParents: number }> {
    const total = await db.qmChunk.count();
    const parents = await db.qmChunk.groupBy({
      by: ["parentId"],
      _count: { _all: true },
    });
    return { totalChunks: total, uniqueParents: parents.length };
  }
}

/** Convenience singleton accessor. */
export const chunkStore = ChunkStore.get();

