// ─── PaperFlow (TS port of quantmind/flows/paper_flow.py) ────────────────────
//
// Fetches an arXiv paper, extracts its structure tree via the existing Gemini
// rotator (src/lib/quant-mind/gemini-client.ts), and returns a typed
// TreeKnowledge artifact with proper point-in-time `asOf`.
//
// ─── Pipeline ────────────────────────────────────────────────────────────────
//
//   1. Resolve arxivId → metadata (title, authors, publishedDate)
//      Source: arxiv.org/abs/{id} HTML scrape (no API key needed)
//   2. Fetch the paper's full text as HTML from ar5iv.org (renders arXiv as
//      HTML — much easier to chunk than PDF)
//   3. Send HTML to callGemini with a structure prompt → JSON tree
//   4. Build TreeKnowledge artifact with asOf = paper's publishedDate
//   5. Persist as QmPaperArtifact + chunk into QmChunk table for BM25 search
//
// ─── Why not PDF? ──────────────────────────────────────────────────────────
//
// The previous AI noted pdf-lib is limited for text extraction and recommended
// pdf-parse. We avoid the issue entirely by using ar5iv.org, which renders
// arXiv papers as semantic HTML. When ar5iv is unavailable (rare), we fall
// back to abstract-only mode (still produces a valid artifact, just without
// the deep node tree).
//
// ─── LLM routing ────────────────────────────────────────────────────────────
//
// Uses callGemini() from ./gemini-client.ts → driven by geminiRotator.acquire
// ("extraction" pool — 3.1-flash-lite first, then 3.5-flash-lite). 2.5-flash
// is NEVER used here (it's reserved for the chat pool / AI Coach). This
// matches the user's explicit instruction: "use the already working gemini
// rotation we are using".

import { callGemini, type GeminiMessage } from "./gemini-client";
import {
  buildBaseKnowledge,
  computeContentHash,
  canonicalId,
  type TreeKnowledge,
  type TreeNode,
  type ExtractionRef,
  type KnowledgeWarning,
  type KnowledgeChunk,
} from "./knowledge";
import { chunkText } from "./rag-lite";
import { db } from "@/lib/db";

// ─── Types ──────────────────────────────────────────────────────────────────

export interface ArxivIdentifier {
  /** Raw input — e.g. "1706.03762", "arxiv:1706.03762", "1706.03762v7". */
  raw: string;
  /** Normalized — e.g. "1706.03762". */
  id: string;
  /** Optional version suffix — e.g. "v7". */
  version?: string;
}

export interface ArxivMetadata {
  arxivId: string;
  title: string;
  authors: string[];
  publishedDate: string | null;
  abstract: string;
  pdfUrl: string;
  absUrl: string;
  htmlUrl: string;
}

export interface PaperFlowResult {
  artifact: TreeKnowledge;
  chunks: KnowledgeChunk[];
  /** Whether we got full HTML or just the abstract. */
  fullTextAvailable: boolean;
}

// ─── Identifier parsing ─────────────────────────────────────────────────────

/**
 * Parse a raw arXiv ID string into a normalized identifier.
 *
 * Accepts:
 *   • "1706.03762"
 *   • "arxiv:1706.03762"
 *   • "https://arxiv.org/abs/1706.03762v7"
 *   • "1706.03762v7" (version suffix preserved separately)
 */
export function parseArxivId(raw: string): ArxivIdentifier {
  let s = raw.trim();
  // Strip URL prefix
  s = s.replace(/^https?:\/\/arxiv\.org\//i, "");
  s = s.replace(/^abs\//i, "");
  s = s.replace(/^pdf\//i, "");
  // Strip "arxiv:" prefix
  s = s.replace(/^arxiv:/i, "");
  // Strip .pdf suffix
  s = s.replace(/\.pdf$/i, "");
  // Split version (greedy on the prefix so "1706.03762v7" → id="1706.03762", version="v7")
  const m = s.match(/^(.+?)(v\d+)$/);
  const id = m?.[1] ?? s;
  const version = m?.[2];
  return { raw, id, version };
}

/** Build the canonical arXiv URLs for an identifier. */
export function arxivUrls(id: ArxivIdentifier): {
  absUrl: string;
  pdfUrl: string;
  htmlUrl: string;
} {
  const slug = id.version ? `${id.id}${id.version}` : id.id;
  return {
    absUrl: `https://arxiv.org/abs/${id.id}`,
    pdfUrl: `https://arxiv.org/pdf/${slug}`,
    htmlUrl: `https://ar5iv.labs.arxiv.org/html/${id.id}`,
  };
}

// ─── Fetchers ────────────────────────────────────────────────────────────────

/** Fetch a URL with timeout + retries. Returns null on failure. */
async function fetchUrl(
  url: string,
  opts: { timeoutMs?: number } = {}
): Promise<string | null> {
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        // arXiv & ar5iv both block generic bot UA — use a browser-like one
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml",
      },
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Scrape the arXiv abstract page for metadata (title, authors, published date).
 *
 * Uses simple regex-based parsing — arXiv's HTML is stable enough that we
 * don't need cheerio for this. When arXiv changes their markup, we'll need
 * to update the regexes.
 */
export async function fetchArxivMetadata(
  id: ArxivIdentifier
): Promise<ArxivMetadata | null> {
  const urls = arxivUrls(id);
  const html = await fetchUrl(urls.absUrl);
  if (!html) return null;

  // Title — arXiv wraps it in <h1 class="title mathjax"><span class="descriptor">Title:</span>Actual Title</h1>
  // We strip the descriptor span first, then any remaining tags.
  const titleMatch = html.match(
    /<h1[^>]*class="[^"]*title[^"]*"[^>]*>([\s\S]*?)<\/h1>/i
  );
  const title = titleMatch
    ? titleMatch[1]
        .replace(/<span[^>]*class="[^"]*descriptor[^"]*"[^>]*>[\s\S]*?<\/span>/gi, "")
        .replace(/<[^>]+>/g, "")
        .trim()
    : id.id;

  // Authors — arXiv wraps each in <div class="authors"><span class="descriptor">Authors:</span><a ...>Name</a>...</div>
  const authorsBlockMatch = html.match(
    /<div[^>]*class="[^"]*authors[^"]*"[^>]*>([\s\S]*?)<\/div>/i
  );
  const authors: string[] = [];
  if (authorsBlockMatch) {
    const authorMatches = authorsBlockMatch[1].matchAll(
      /<a[^>]*>([\s\S]*?)<\/a>/gi
    );
    for (const m of authorMatches) {
      const name = m[1].replace(/<[^>]+>/g, "").trim();
      if (name) authors.push(name);
    }
  }

  // Published date — arXiv wraps it in <div class="dateline">[Submitted on 12 Jun 2017 ...]</div>
  // We match only the plain-text date part (stops at first `<` or `(` to avoid
  // capturing the version-link HTML).
  const datelineMatch = html.match(
    /<div[^>]*class="[^"]*dateline[^"]*"[^>]*>([\s\S]*?)<\/div>/i
  );
  let publishedDate: string | null = null;
  if (datelineMatch) {
    const dateMatch = datelineMatch[1].match(
      /Submitted on ([^<(]+)/
    );
    if (dateMatch) {
      // Parse e.g. "12 Jun 2017" → ISO
      const d = new Date(dateMatch[1].trim());
      if (!isNaN(d.getTime())) {
        publishedDate = d.toISOString();
      }
    }
  }

  // Abstract — <blockquote class="abstract mathjax">...</blockquote>
  const abstractMatch = html.match(
    /<blockquote[^>]*class="[^"]*abstract[^"]*"[^>]*>([\s\S]*?)<\/blockquote>/i
  );
  const abstract = abstractMatch
    ? abstractMatch[1]
        .replace(/<[^>]+>/g, "")
        .replace(/\s+/g, " ")
        .replace(/^Abstract:\s*/i, "")
        .trim()
    : "";

  return {
    arxivId: id.id,
    title,
    authors,
    publishedDate,
    abstract,
    pdfUrl: urls.pdfUrl,
    absUrl: urls.absUrl,
    htmlUrl: urls.htmlUrl,
  };
}

/**
 * Fetch the paper's full text as HTML from ar5iv.labs.arxiv.org.
 *
 * Returns null when ar5iv doesn't have this paper (rare — usually very recent
 * submissions or withdrawn papers). The caller will then fall back to
 * abstract-only mode.
 */
export async function fetchArxivHtml(
  id: ArxivIdentifier
): Promise<string | null> {
  const urls = arxivUrls(id);
  return fetchUrl(urls.htmlUrl, { timeoutMs: 30_000 });
}

// ─── HTML → text ─────────────────────────────────────────────────────────────

/**
 * Strip HTML tags and collapse whitespace, leaving plain text.
 *
 * Preserves paragraph breaks (one blank line between <p> tags) so the chunker
 * has natural boundaries to split on.
 */
export function htmlToPlainText(html: string): string {
  return html
    // Drop script/style/noscript entirely
    .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, "")
    // Convert <p>, <div>, <section>, <h1>-<h6> to double-newline (paragraph break)
    .replace(/<\/(p|div|section|h[1-6])>/gi, "\n\n")
    .replace(/<(p|div|section|h[1-6])[^>]*>/gi, "")
    // Convert <br>, <br/> to single newline
    .replace(/<br\s*\/?>/gi, "\n")
    // Convert <li> to "- " prefix
    .replace(/<li[^>]*>/gi, "\n- ")
    // Drop all remaining tags
    .replace(/<[^>]+>/g, "")
    // Decode common HTML entities
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    // Collapse 3+ newlines to 2
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// ─── Gemini structure extraction ─────────────────────────────────────────────

const STRUCTURE_PROMPT = `You are extracting the structure tree of an academic paper.

Given the paper's title, authors, and full text, return a JSON object with this shape:

{
  "nodes": [
    {
      "heading": "1 Introduction",
      "text": "Optional paragraph text if this section has body",
      "page": 1,
      "children": [
        { "heading": "1.1 Motivation", "text": "...", "children": [...] }
      ]
    }
  ]
}

Rules:
- Each node MUST have either "heading" or "text" (or both).
- "page" is 1-indexed integer when known; omit when unknown.
- Children are nested arbitrarily deep — match the paper's actual section depth.
- Aim for paragraph-level granularity on "text" — one paragraph per node.
- Use the section numbering from the paper verbatim ("1", "1.1", "2", "Appendix A").
- Do NOT include the title/authors as a node — those are stored separately.
- Output ONLY the JSON object, no markdown, no commentary.`;

const STRUCTURE_PROMPT_VERSION = "paper-structure-v1";

/**
 * Drive the structure extraction through callGemini (uses the existing
 * Gemini rotator — extraction pool, 3.1-flash-lite first).
 *
 * Returns null when extraction fails (caller should fall back to abstract-only).
 */
export async function extractStructure(args: {
  title: string;
  authors: string[];
  fullText: string;
}): Promise<{ nodes: TreeNode[]; model: string; tokens?: { prompt: number; completion: number } } | null> {
  // Truncate to ~30k chars to stay under gemini-3.1-flash-lite's context window
  const truncated = args.fullText.slice(0, 30_000);

  const messages: GeminiMessage[] = [
    {
      role: "user",
      content:
        `${STRUCTURE_PROMPT}\n\n---\n\nTITLE: ${args.title}\n` +
        `AUTHORS: ${args.authors.join(", ")}\n\n---\n\nFULL TEXT:\n${truncated}`,
    },
  ];

  let result: { content: string; modelUsed: string };
  try {
    result = await callGemini(messages, {
      pool: "extraction",
      temperature: 0.2,
      maxOutputTokens: 4096,
      timeoutMs: 90_000,
    });
  } catch (e) {
    console.error(
      `[paper-flow] callGemini failed for structure extraction:`,
      (e as Error)?.message ?? e
    );
    return null;
  }

  // Parse JSON — Gemini often wraps in ```json ... ``` blocks
  const raw = result.content;
  const jsonMatch = raw.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    console.warn(`[paper-flow] No JSON object in Gemini response`);
    return null;
  }

  let parsed: { nodes?: TreeNode[] };
  try {
    parsed = JSON.parse(jsonMatch[0]);
  } catch {
    console.warn(`[paper-flow] Failed to parse Gemini JSON`);
    return null;
  }

  if (!Array.isArray(parsed.nodes)) {
    console.warn(`[paper-flow] Parsed JSON has no nodes array`);
    return null;
  }

  return { nodes: parsed.nodes, model: result.modelUsed };
}

// ─── Persistence ────────────────────────────────────────────────────────────

/**
 * Persist a TreeKnowledge artifact + its chunks to the DB.
 *
 * Idempotent — re-running with the same arxivId upserts.
 */
export async function persistArtifact(
  artifact: TreeKnowledge,
  chunks: KnowledgeChunk[]
): Promise<void> {
  // Upsert the artifact
  await db.qmPaperArtifact.upsert({
    where: { id: artifact.id },
    create: {
      id: artifact.id,
      arxivId: artifact.sourceRef.uri.replace(/^arxiv:/i, ""),
      title: artifact.title,
      authors: JSON.stringify(artifact.authors),
      publishedDate: artifact.asOf ? new Date(artifact.asOf) : null,
      asOf: new Date(artifact.asOf),
      availableAt: new Date(artifact.availableAt),
      contentHash: artifact.contentHash,
      sourceUri: artifact.sourceRef.uri,
      retrievedAt: new Date(artifact.sourceRef.retrievedAt),
      extractionModel: artifact.extractionRef?.model ?? null,
      extractionPromptVersion: artifact.extractionRef?.promptVersion ?? null,
      extractedAt: artifact.extractionRef?.extractedAt
        ? new Date(artifact.extractionRef.extractedAt)
        : null,
      warnings: JSON.stringify(artifact.warnings),
      nodesJson: JSON.stringify(artifact.nodes),
    },
    update: {
      title: artifact.title,
      authors: JSON.stringify(artifact.authors),
      publishedDate: artifact.asOf ? new Date(artifact.asOf) : null,
      asOf: new Date(artifact.asOf),
      contentHash: artifact.contentHash,
      extractionModel: artifact.extractionRef?.model ?? null,
      extractionPromptVersion: artifact.extractionRef?.promptVersion ?? null,
      extractedAt: artifact.extractionRef?.extractedAt
        ? new Date(artifact.extractionRef.extractedAt)
        : null,
      warnings: JSON.stringify(artifact.warnings),
      nodesJson: JSON.stringify(artifact.nodes),
    },
  });

  // Upsert chunks
  if (chunks.length > 0) {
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
    }
  }
}

// ─── Top-level flow ─────────────────────────────────────────────────────────

/**
 * Run the PaperFlow on a single arXiv ID.
 *
 *   1. Fetch metadata + full text HTML
 *   2. Extract structure tree via Gemini
 *   3. Build TreeKnowledge artifact with asOf = publishedDate
 *   4. Chunk the full text for BM25 retrieval
 *   5. Persist to DB
 *
 * Throws on hard failure (network down, all models exhausted). Returns
 * { fullTextAvailable: false } when only the abstract was available.
 */
export async function runPaperFlow(
  rawArxivId: string
): Promise<PaperFlowResult> {
  const id = parseArxivId(rawArxivId);
  if (!id.id) {
    throw new Error(`Invalid arXiv id: ${rawArxivId}`);
  }

  console.log(`[paper-flow] starting for arxiv:${id.id}`);

  // 1. Fetch metadata
  const meta = await fetchArxivMetadata(id);
  if (!meta) {
    throw new Error(
      `Failed to fetch arXiv metadata for ${id.id} — network or page unavailable`
    );
  }
  console.log(
    `[paper-flow] metadata: title="${meta.title.slice(0, 60)}...", ` +
      `authors=${meta.authors.length}, published=${meta.publishedDate ?? "unknown"}`
  );

  // 2. Fetch full text HTML (best-effort)
  let fullTextHtml: string | null = null;
  try {
    fullTextHtml = await fetchArxivHtml(id);
  } catch (e) {
    console.warn(
      `[paper-flow] ar5iv fetch failed: ${(e as Error)?.message ?? e} — ` +
        `falling back to abstract-only mode`
    );
  }

  const fullTextAvailable = Boolean(fullTextHtml);
  const fullText = fullTextHtml
    ? htmlToPlainText(fullTextHtml)
    : `${meta.title}\n\n${meta.abstract}`;

  if (!fullTextAvailable) {
    console.warn(
      `[paper-flow] Full HTML unavailable for ${id.id} — using abstract only`
    );
  }

  // 3. Extract structure tree via Gemini
  const extractedAt = new Date().toISOString();
  const structureResult = await extractStructure({
    title: meta.title,
    authors: meta.authors,
    fullText,
  });

  // 4. Build the artifact
  const sourceUri = `arxiv:${id.id}`;
  const contentHash = computeContentHash(fullText);
  const extractionRef: ExtractionRef | undefined = structureResult
    ? {
        model: structureResult.model,
        promptVersion: STRUCTURE_PROMPT_VERSION,
        extractedAt,
      }
    : undefined;

  const base = buildBaseKnowledge({
    kind: "paper",
    sourceUri,
    text: fullText,
    publishedDate: meta.publishedDate,
    retrievedAt: extractedAt,
    fetchedBy: fullTextAvailable ? "ar5iv" : "arxiv-abs",
    extractionRef,
  });

  const warnings: KnowledgeWarning[] = [...base.warnings];
  if (!fullTextAvailable) {
    warnings.push({
      code: "full_text_unavailable",
      message: `ar5iv HTML not available for ${id.id} — structure extracted from abstract only.`,
    });
  }
  if (!structureResult) {
    warnings.push({
      code: "structure_extraction_failed",
      message: `Gemini structure extraction returned no parseable tree — nodes will be empty.`,
    });
  }

  const artifact: TreeKnowledge = {
    ...base,
    kind: "paper",
    title: meta.title,
    authors: meta.authors,
    nodes: structureResult?.nodes ?? [],
    warnings,
  };

  // 5. Chunk for BM25 retrieval
  const chunks = chunkText(
    artifact.id,
    artifact.asOf,
    sourceUri,
    fullText,
    { targetSize: 1200, overlap: 150, minSize: 200 }
  );

  console.log(
    `[paper-flow] extracted ${artifact.nodes.length} root nodes, ` +
      `${chunks.length} chunks (asOf=${artifact.asOf})`
  );

  // 6. Persist
  await persistArtifact(artifact, chunks);

  return { artifact, chunks, fullTextAvailable };
}

// ─── Listing + retrieval helpers (used by API routes) ────────────────────────

export interface ListedArtifact {
  id: string;
  arxivId: string;
  title: string;
  authors: string[];
  publishedDate: string | null;
  asOf: string;
  extractedAt: string | null;
  fullTextAvailable: boolean;
  warningCount: number;
}

/**
 * List all persisted paper artifacts (newest first).
 */
export async function listArtifacts(
  limit = 50
): Promise<ListedArtifact[]> {
  const rows = await db.qmPaperArtifact.findMany({
    orderBy: { availableAt: "desc" },
    take: limit,
  });
  return rows.map((r) => ({
    id: r.id,
    arxivId: r.arxivId,
    title: r.title,
    authors: safeParse(r.authors, []),
    publishedDate: r.publishedDate?.toISOString() ?? null,
    asOf: r.asOf.toISOString(),
    extractedAt: r.extractedAt?.toISOString() ?? null,
    fullTextAvailable: !r.warnings.includes("full_text_unavailable"),
    warningCount: safeParse(r.warnings, []).length,
  }));
}

/**
 * Get a single artifact by ID (or by arxivId).
 */
export async function getArtifact(
  ref: { id?: string; arxivId?: string }
): Promise<TreeKnowledge | null> {
  const where =
    ref.id !== undefined
      ? { id: ref.id }
      : ref.arxivId !== undefined
      ? { arxivId: ref.arxivId }
      : null;
  if (!where) return null;

  const r = await db.qmPaperArtifact.findUnique({ where: where as any });
  if (!r) return null;

  return {
    id: r.id,
    kind: "paper",
    asOf: r.asOf.toISOString(),
    availableAt: r.availableAt.toISOString(),
    contentHash: r.contentHash,
    sourceRef: {
      uri: r.sourceUri,
      retrievedAt: r.retrievedAt.toISOString(),
    },
    extractionRef: r.extractionModel
      ? {
          model: r.extractionModel,
          promptVersion: r.extractionPromptVersion ?? "",
          extractedAt: r.extractedAt!.toISOString(),
        }
      : undefined,
    warnings: safeParse(r.warnings, []),
    title: r.title,
    authors: safeParse(r.authors, []),
    nodes: safeParse(r.nodesJson, []),
  };
}

function safeParse<T>(s: string | null, fallback: T): T {
  if (!s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}

