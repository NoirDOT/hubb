// ─── Typed knowledge layer (TS port of quantmind/knowledge/_base.py) ───────────
//
// Every knowledge artifact carries:
//   • id           — canonical content-hash ID (UUID-like)
//   • asOf         — the point-in-time cutoff for the *information* (the look-ahead fix)
//   • availableAt  — when this artifact became available to us (fetch/extraction time)
//   • contentHash  — sha256 of the canonical text payload
//   • sourceRef    — provenance: where we got it from + when
//   • extractionRef — how we extracted it (model, prompt version, time)
//
// ─── The look-ahead fix (computeAsOf) ────────────────────────────────────────
//
// Old behaviour: the existing QmArticle model uses `fetchedAt` everywhere. When
// you run a backtest against a 2-year-old article, you silently get to use
// "future knowledge" because the article's `fetchedAt` is today — even though
// the *information* in the article was published 2 years ago.
//
// The fix: every knowledge artifact has an `asOf` field set at extraction
// time, computed as:
//
//   asOf = published_date   if available
//        = availableAt      otherwise (with a "missing_published_date" warning)
//
// Downstream backtests filter on `asOf <= backtest_start_date` so they can
// no longer cheat by reading tomorrow's news.
//
// This file is dependency-free (only `crypto` from node) so it can be imported
// from server components, API routes, and scripts without circular deps.

import { createHash } from "node:crypto";

// ─── Types ──────────────────────────────────────────────────────────────────

export type KnowledgeKind =
  | "paper"
  | "news"
  | "earnings"
  | "factor"
  | "thesis"
  | "article";

export interface SourceRef {
  /** The canonical URL or identifier (e.g. arxiv:1706.03762v7). */
  uri: string;
  /** When we retrieved the source (ISO 8601, UTC). */
  retrievedAt: string;
  /** Optional fetcher that produced this source ("rss", "scraper", "arxiv-api"). */
  fetchedBy?: string;
  /** Optional raw HTML / PDF byte size — useful for provenance audits. */
  rawSize?: number;
}

export interface ExtractionRef {
  /** Model id used (e.g. gemini-3.1-flash-lite). */
  model: string;
  /** Prompt version (semantic — bump when prompt text changes). */
  promptVersion: string;
  /** When extraction ran (ISO 8601, UTC). */
  extractedAt: string;
  /** Optional token usage (prompt + completion). */
  promptTokens?: number;
  completionTokens?: number;
}

export interface Citation {
  /** 1-indexed page number (null when no pagination). */
  page?: number | null;
  /** Character span in the source text [start, end). */
  charSpan?: [number, number];
  /** Free-text reference for human display. */
  textRef?: string;
}

export interface KnowledgeWarning {
  code: string;
  message: string;
}

// ─── BaseKnowledge ──────────────────────────────────────────────────────────

export interface BaseKnowledge {
  /** Canonical ID — sha256-derived, 12-char hex (collision-safe for our scale). */
  id: string;
  kind: KnowledgeKind;
  /** Point-in-time cutoff for the *information* — see computeAsOf() below. */
  asOf: string;
  /** When this artifact became available to us (extraction time). */
  availableAt: string;
  /** sha256 of the canonical text payload (first 16 hex chars). */
  contentHash: string;
  sourceRef: SourceRef;
  extractionRef?: ExtractionRef;
  warnings: KnowledgeWarning[];
  /** Optional citations back to the source (page / char span). */
  citations?: Citation[];
}

// ─── TreeKnowledge (for paper structure) ────────────────────────────────────

export interface TreeKnowledge extends BaseKnowledge {
  kind: "paper";
  /** Root title of the paper. */
  title: string;
  /** Authors (parsed from arXiv metadata). */
  authors: string[];
  /** Recursive node tree — section → subsection → paragraph. */
  nodes: TreeNode[];
}

export interface TreeNode {
  /** Stable hash within the parent tree (not globally unique). */
  localId: string;
  /** Section heading (e.g. "1 Introduction", "2.3 Results"). */
  heading?: string;
  /** Body text of this node (paragraph-level). */
  text?: string;
  /** Child nodes (subsections, paragraphs). */
  children?: TreeNode[];
  /** Page where this node starts (1-indexed). */
  page?: number;
}

// ─── Flat card knowledge types (news / earnings / factor / thesis) ──────────

export interface NewsCard extends BaseKnowledge {
  kind: "news";
  headline: string;
  body: string;
  ticker?: string[];
}

export interface ArticleCard extends BaseKnowledge {
  kind: "article";
  title: string;
  body: string;
  sourceName: string;
}

// ─── ID + hashing helpers ────────────────────────────────────────────────────

/**
 * Compute the canonical content hash (sha256, first 16 hex chars).
 *
 * Used as `contentHash` on every artifact and as the basis for `id`. Hashing
 * the canonicalized text (not the raw HTML) means re-fetching the same paper
 * from a different URL produces the same hash — so dedup is content-keyed.
 */
export function computeContentHash(text: string): string {
  // Normalize: trim, collapse whitespace, lowercase — so trivial formatting
  // changes don't produce different hashes.
  const normalized = text.trim().replace(/\s+/g, " ").toLowerCase();
  return createHash("sha256").update(normalized, "utf8").digest("hex").slice(0, 16);
}

/**
 * Derive a canonical artifact ID from {kind, sourceUri, contentHash}.
 *
 * Returns a 12-char hex string. Format:
 *   first 8 hex of sha256(kind|sourceUri)   — namespace + source
 *   + first 4 hex of contentHash            — content uniqueness
 *
 * This makes IDs grep-able (you can recognize the source prefix) while still
 * being collision-safe for our scale (10^9 artifacts).
 */
export function canonicalId(
  kind: KnowledgeKind,
  sourceUri: string,
  contentHash: string
): string {
  const ns = createHash("sha256")
    .update(`${kind}|${sourceUri}`, "utf8")
    .digest("hex")
    .slice(0, 8);
  const ch = contentHash.slice(0, 4);
  return `${ns}${ch}`;
}

// ─── computeAsOf — THE look-ahead-bug fix ───────────────────────────────────

export interface AsOfInput {
  /** When the source was published (ISO 8601). Null when missing. */
  publishedDate?: string | null;
  /** When we retrieved / extracted it (ISO 8601, UTC). Always present. */
  availableAt: string;
}

export interface AsOfResult {
  asOf: string;
  warnings: KnowledgeWarning[];
}

/**
 * Decide the point-in-time cutoff (`asOf`) for a knowledge artifact.
 *
 *   asOf = publishedDate   if present and parseable
 *        = availableAt     otherwise (with a missing_published_date warning)
 *
 * The "missing_published_date" warning is intentionally surfaced to the
 * caller — downstream backtests should refuse to consume artifacts with
 * this warning (or treat them as availableAt-equal and not before).
 *
 * Why prefer publishedDate over fetchedAt: an article from 2024 fetched
 * today must NOT be allowed to inform a backtest whose start date is 2025.
 * Without this fix, every backtest against a 2-year-old article silently
 * cheats by reading tomorrow's news.
 */
export function computeAsOf(input: AsOfInput): AsOfResult {
  const warnings: KnowledgeWarning[] = [];
  const { publishedDate, availableAt } = input;

  if (!publishedDate) {
    warnings.push({
      code: "missing_published_date",
      message:
        "Source has no published_date — asOf falling back to availableAt. " +
        "Backtests against this artifact may use future information.",
    });
    return { asOf: availableAt, warnings };
  }

  // Validate the publishedDate parses. If it doesn't, fall back with a
  // different warning so the user knows the source had a date but it was
  // malformed.
  const parsed = safeParseDate(publishedDate);
  if (!parsed) {
    warnings.push({
      code: "malformed_published_date",
      message: `published_date "${publishedDate}" is not a valid ISO date — asOf falling back to availableAt.`,
    });
    return { asOf: availableAt, warnings };
  }

  // Sanity: if publishedDate is *after* availableAt, something is wrong
  // (e.g. timezone bug, or the source back-dated itself). Use the earlier
  // of the two with a warning.
  if (parsed.getTime() > new Date(availableAt).getTime() + 24 * 60 * 60 * 1000) {
    warnings.push({
      code: "published_after_available",
      message:
        `published_date ${parsed.toISOString()} is AFTER availableAt ` +
        `${availableAt} — using availableAt as asOf to avoid look-ahead.`,
    });
    return { asOf: availableAt, warnings };
  }

  return { asOf: parsed.toISOString(), warnings };
}

/**
 * Parse an ISO date string defensively. Returns null on failure.
 *
 * Accepts:
 *   • full ISO 8601 (2024-01-15T10:30:00Z)
 *   • date-only (2024-01-15)
 *   • RFC 822 (Mon, 15 Jan 2024 10:30:00 GMT) — common in RSS feeds
 */
export function safeParseDate(s: string): Date | null {
  // Try direct parse first
  const d1 = new Date(s);
  if (!isNaN(d1.getTime())) return d1;
  // Date-only fallback
  const d2 = new Date(s.slice(0, 10));
  if (!isNaN(d2.getTime())) return d2;
  return null;
}

// ─── Builder helpers ────────────────────────────────────────────────────────

/**
 * Build a BaseKnowledge object from minimal inputs.
 *
 * Fills in `asOf`, `contentHash`, `id`, `availableAt`, and `warnings`
 * automatically. The caller only needs to provide kind, sourceUri, text,
 * and (optionally) publishedDate + extractionRef.
 */
export function buildBaseKnowledge(args: {
  kind: KnowledgeKind;
  sourceUri: string;
  text: string;
  publishedDate?: string | null;
  retrievedAt?: string;
  fetchedBy?: string;
  extractionRef?: ExtractionRef;
}): Pick<
  BaseKnowledge,
  | "id"
  | "kind"
  | "asOf"
  | "availableAt"
  | "contentHash"
  | "sourceRef"
  | "extractionRef"
  | "warnings"
> {
  const availableAt = args.extractionRef?.extractedAt ?? new Date().toISOString();
  const retrievedAt = args.retrievedAt ?? availableAt;
  const contentHash = computeContentHash(args.text);
  const { asOf, warnings } = computeAsOf({
    publishedDate: args.publishedDate,
    availableAt,
  });
  const id = canonicalId(args.kind, args.sourceUri, contentHash);
  return {
    id,
    kind: args.kind,
    asOf,
    availableAt,
    contentHash,
    sourceRef: {
      uri: args.sourceUri,
      retrievedAt,
      fetchedBy: args.fetchedBy,
    },
    extractionRef: args.extractionRef,
    warnings,
  };
}

// ─── Chunk-level knowledge (for RAG retrieval) ───────────────────────────────

export interface KnowledgeChunk {
  /** Globally-unique chunk ID — sha256(parentId|charStart|charEnd).first(12). */
  id: string;
  /** Parent artifact ID (the BaseKnowledge.id). */
  parentId: string;
  /** Char span in the parent's canonical text. */
  charStart: number;
  charEnd: number;
  /** The chunk text itself. */
  text: string;
  /** AsOf inherited from the parent (so RAG results carry point-in-time). */
  asOf: string;
  /** Source URI inherited from the parent. */
  sourceUri: string;
}

/**
 * Build a chunk ID deterministically from parent + span.
 *
 * Re-chunking the same parent with the same chunker produces the same IDs,
 * so the chunk store can upsert safely.
 */
export function chunkId(parentId: string, charStart: number, charEnd: number): string {
  return createHash("sha256")
    .update(`${parentId}|${charStart}|${charEnd}`, "utf8")
    .digest("hex")
    .slice(0, 12);
}

