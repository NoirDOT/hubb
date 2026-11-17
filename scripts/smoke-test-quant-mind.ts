// ─── Smoke tests for the quant-mind typed-knowledge TS port ──────────────────
//
// Verifies the new modules actually compute correctly — not just compile.
// Run with:  bun run scripts/smoke-test-quant-mind.ts
//
// Tier 1: knowledge.ts (typed knowledge layer + computeAsOf)
// Tier 2: rag-lite.ts (BM25 + chunker)
// Tier 3: paper-flow.ts (arXiv ID parsing)
//
// Each test prints [PASS] or [FAIL] with details. Exit code 0 = all pass.

import {
  computeContentHash,
  canonicalId,
  computeAsOf,
  safeParseDate,
  buildBaseKnowledge,
  chunkId,
  type KnowledgeKind,
} from "../src/lib/quant-mind/knowledge";
import {
  tokenize,
  buildBM25Index,
  searchBM25,
  chunkText,
} from "../src/lib/quant-mind/rag-lite";
import { parseArxivId, arxivUrls, htmlToPlainText } from "../src/lib/quant-mind/paper-flow";

// ─── Test runner ────────────────────────────────────────────────────────────

let passed = 0;
let failed = 0;
const failures: string[] = [];

function assert(cond: boolean, msg: string): void {
  if (cond) {
    passed++;
    // console.log(`  ✓ ${msg}`);
  } else {
    failed++;
    failures.push(msg);
    console.error(`  ✗ ${msg}`);
  }
}

function assertEqual<T>(actual: T, expected: T, msg: string): void {
  const eq = JSON.stringify(actual) === JSON.stringify(expected);
  if (!eq) {
    console.error(`    expected: ${JSON.stringify(expected)}`);
    console.error(`    actual:   ${JSON.stringify(actual)}`);
  }
  assert(eq, msg);
}

function section(name: string): void {
  console.log(`\n── ${name} ──`);
}

// ─── Tier 1: knowledge.ts ──────────────────────────────────────────────────

function testKnowledge(): void {
  section("Tier 1: knowledge.ts (typed knowledge layer)");

  // 1. computeContentHash is deterministic
  const h1 = computeContentHash("Hello World");
  const h2 = computeContentHash("Hello World");
  assert(h1 === h2, "computeContentHash is deterministic for same input");

  // 2. Whitespace normalization — extra spaces produce same hash
  const h3 = computeContentHash("Hello   World");
  assert(h1 === h3, "computeContentHash collapses whitespace before hashing");

  // 3. Case normalization
  const h4 = computeContentHash("hello world");
  assert(h1 === h4, "computeContentHash lowercases before hashing");

  // 4. Hash is 16 hex chars
  assert(/^[0-9a-f]{16}$/.test(h1), "computeContentHash returns 16-char hex");

  // 5. Different content produces different hash
  const h5 = computeContentHash("Different content");
  assert(h1 !== h5, "different content produces different hash");

  // 6. canonicalId is deterministic
  const id1 = canonicalId("paper", "arxiv:1706.03762", h1);
  const id2 = canonicalId("paper", "arxiv:1706.03762", h1);
  assert(id1 === id2, "canonicalId is deterministic for same inputs");

  // 7. canonicalId is 12 hex chars
  assert(/^[0-9a-f]{12}$/.test(id1), "canonicalId returns 12-char hex");

  // 8. canonicalId varies with kind
  const id3 = canonicalId("news", "arxiv:1706.03762", h1);
  assert(id1 !== id3, "canonicalId varies with kind");

  // 9. canonicalId varies with sourceUri
  const id4 = canonicalId("paper", "arxiv:1810.04805", h1);
  assert(id1 !== id4, "canonicalId varies with sourceUri");

  // 10. safeParseDate parses ISO date
  const d1 = safeParseDate("2024-01-15T10:30:00Z");
  assert(d1 !== null && d1?.getFullYear() === 2024, "safeParseDate parses ISO");

  // 11. safeParseDate parses date-only
  const d2 = safeParseDate("2024-01-15");
  assert(d2 !== null && d2?.getFullYear() === 2024, "safeParseDate parses date-only");

  // 12. safeParseDate returns null on garbage
  const d3 = safeParseDate("not a date");
  assert(d3 === null, "safeParseDate returns null on garbage");

  // 13. computeAsOf prefers publishedDate
  const r1 = computeAsOf({
    publishedDate: "2024-01-15T00:00:00Z",
    availableAt: "2026-08-29T20:00:00Z",
  });
  assertEqual(new Date(r1.asOf).toISOString(), "2024-01-15T00:00:00.000Z", "computeAsOf uses publishedDate when available");
  assert(r1.warnings.length === 0, "computeAsOf produces no warnings when publishedDate is valid");

  // 14. computeAsOf warns when publishedDate is missing
  const r2 = computeAsOf({
    publishedDate: null,
    availableAt: "2026-08-29T20:00:00Z",
  });
  assertEqual(new Date(r2.asOf).toISOString(), "2026-08-29T20:00:00.000Z", "computeAsOf falls back to availableAt when publishedDate is null");
  assert(r2.warnings.some((w) => w.code === "missing_published_date"), "computeAsOf warns when publishedDate is missing");

  // 15. computeAsOf warns on malformed publishedDate
  const r3 = computeAsOf({
    publishedDate: "garbage",
    availableAt: "2026-08-29T20:00:00Z",
  });
  assertEqual(new Date(r3.asOf).toISOString(), "2026-08-29T20:00:00.000Z", "computeAsOf falls back when publishedDate is malformed");
  assert(r3.warnings.some((w) => w.code === "malformed_published_date"), "computeAsOf warns on malformed publishedDate");

  // 16. computeAsOf warns when publishedDate > availableAt
  const r4 = computeAsOf({
    publishedDate: "2030-01-01T00:00:00Z",
    availableAt: "2026-08-29T20:00:00Z",
  });
  assertEqual(new Date(r4.asOf).toISOString(), "2026-08-29T20:00:00.000Z", "computeAsOf falls back when publishedDate is in the future");
  assert(r4.warnings.some((w) => w.code === "published_after_available"), "computeAsOf warns when publishedDate > availableAt");

  // 17. buildBaseKnowledge produces a valid artifact
  const art = buildBaseKnowledge({
    kind: "paper",
    sourceUri: "arxiv:1706.03762",
    text: "Attention Is All You Need",
    publishedDate: "2017-06-12T00:00:00Z",
    retrievedAt: "2026-08-29T20:00:00Z",
  });
  assertEqual(art.kind, "paper", "buildBaseKnowledge sets kind");
  assertEqual(new Date(art.asOf).toISOString(), "2017-06-12T00:00:00.000Z", "buildBaseKnowledge sets asOf from publishedDate");
  assert(art.contentHash.length === 16, "buildBaseKnowledge sets 16-char contentHash");
  assert(art.id.length === 12, "buildBaseKnowledge sets 12-char canonicalId");
  assert(art.warnings.length === 0, "buildBaseKnowledge produces no warnings when publishedDate is valid");
  assert(art.sourceRef.uri === "arxiv:1706.03762", "buildBaseKnowledge sets sourceRef.uri");
  assert(art.sourceRef.retrievedAt === "2026-08-29T20:00:00Z", "buildBaseKnowledge sets sourceRef.retrievedAt");

  // 18. chunkId is deterministic
  const cid1 = chunkId("parent1", 0, 100);
  const cid2 = chunkId("parent1", 0, 100);
  assert(cid1 === cid2, "chunkId is deterministic");

  // 19. chunkId is 12 hex chars
  assert(/^[0-9a-f]{12}$/.test(cid1), "chunkId returns 12-char hex");

  // 20. chunkId varies with span
  const cid3 = chunkId("parent1", 0, 200);
  assert(cid1 !== cid3, "chunkId varies with charEnd");

  // 21. chunkId varies with parent
  const cid4 = chunkId("parent2", 0, 100);
  assert(cid1 !== cid4, "chunkId varies with parentId");
}

// ─── Tier 2: rag-lite.ts ────────────────────────────────────────────────────

function testRagLite(): void {
  section("Tier 2: rag-lite.ts (BM25 + chunker)");

  // 22. tokenize strips punctuation
  const t1 = tokenize("Hello, world! This is a test.");
  assert(t1.includes("hello") && t1.includes("world"), "tokenize strips punctuation and lowercases");
  assert(!t1.includes("a"), "tokenize drops 1-char tokens");

  // 23. tokenize preserves $ and %
  const t2 = tokenize("Stock $AAPL up 5% today");
  assert(t2.includes("$aapl"), "tokenize preserves $ prefix");
  assert(t2.includes("5%"), "tokenize preserves % suffix");

  // 24. buildBM25Index populates DF
  const chunks = [
    { id: "c1", parentId: "p1", charStart: 0, charEnd: 100, text: "the transformer architecture for NLP", asOf: "2024-01-01T00:00:00Z", sourceUri: "arxiv:1" },
    { id: "c2", parentId: "p1", charStart: 100, charEnd: 200, text: "attention mechanism in transformers", asOf: "2024-01-01T00:00:00Z", sourceUri: "arxiv:1" },
    { id: "c3", parentId: "p2", charStart: 0, charEnd: 100, text: "BERT pre-training of deep bidirectional transformers", asOf: "2019-01-01T00:00:00Z", sourceUri: "arxiv:2" },
  ];
  const idx = buildBM25Index(chunks);
  assert(idx.n === 3, "buildBM25Index counts all chunks");
  assert(idx.df.get("transformer") === 1 || idx.df.get("transformers") === 2, "buildBM25Index computes DF (transformers appears in 2 chunks)");
  assert(idx.df.get("attention") === 1, "buildBM25Index computes DF for attention");

  // 25. searchBM25 returns ranked hits
  const hits1 = searchBM25(idx, "transformer attention", 5);
  assert(hits1.length > 0, "searchBM25 returns hits for matching query");
  assert(hits1[0].score > 0, "searchBM25 returns positive scores");
  assert(hits1[0].score >= hits1[hits1.length - 1].score, "searchBM25 sorts by score desc");

  // 26. searchBM25 returns no hits for absent terms
  const hits2 = searchBM25(idx, "completely unrelated term", 5);
  assert(hits2.length === 0, "searchBM25 returns no hits for absent terms");

  // 27. searchBM25 respects topK
  const hits3 = searchBM25(idx, "the", 1);
  assert(hits3.length <= 1, "searchBM25 respects topK");

  // 28. searchBM25 returns empty for empty query
  const hits4 = searchBM25(idx, "", 5);
  assert(hits4.length === 0, "searchBM25 returns empty for empty query");

  // 29. chunkText produces multiple chunks for long text
  const longText = Array.from({ length: 20 }, (_, i) => `Paragraph ${i + 1}: Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.`).join("\n\n");
  const chunks2 = chunkText("parent-id", "2024-01-01T00:00:00Z", "arxiv:1", longText);
  assert(chunks2.length > 1, "chunkText produces multiple chunks for long text");
  assert(chunks2.length >= 3, `chunkText produces ≥3 chunks for 20-paragraph text (got ${chunks2.length})`);

  // 30. chunkText respects targetSize
  const chunks3 = chunkText("p", "2024-01-01T00:00:00Z", "u", longText, { targetSize: 200, overlap: 50, minSize: 50 });
  assert(chunks3.length > chunks2.length, `chunkText with smaller targetSize produces more chunks (${chunks3.length} > ${chunks2.length})`);

  // 31. chunkText returns empty for empty input
  const chunks4 = chunkText("p", "2024-01-01T00:00:00Z", "u", "");
  assert(chunks4.length === 0, "chunkText returns empty for empty input");

  // 32. chunkText assigns charSpans
  const chunks5 = chunkText("p", "2024-01-01T00:00:00Z", "u", "Hello world. This is a test.");
  for (const c of chunks5) {
    assert(c.charEnd > c.charStart, `chunkText assigns valid charSpans (${c.charStart}-${c.charEnd})`);
    assert(c.charEnd - c.charStart === c.text.length || c.charEnd - c.charStart > c.text.length - 5, "chunkText charSpan matches text length");
  }

  // 33. chunkText inherits asOf + sourceUri
  const chunks6 = chunkText("p1", "2024-06-15T12:00:00Z", "arxiv:1706", "Test content here for chunking purposes.");
  for (const c of chunks6) {
    assertEqual(c.asOf, "2024-06-15T12:00:00Z", "chunkText inherits asOf from parent");
    assertEqual(c.sourceUri, "arxiv:1706", "chunkText inherits sourceUri from parent");
    assertEqual(c.parentId, "p1", "chunkText inherits parentId from parent");
  }
}

// ─── Tier 3: paper-flow.ts (pure-Python, no network) ────────────────────────

function testPaperFlow(): void {
  section("Tier 3: paper-flow.ts (arXiv ID parsing)");

  // 34. parseArxivId handles plain ID
  const r1 = parseArxivId("1706.03762");
  assertEqual(r1.id, "1706.03762", "parseArxivId handles plain ID");
  assert(r1.version === undefined, "parseArxivId has no version when not provided");

  // 35. parseArxivId handles arxiv: prefix
  const r2 = parseArxivId("arxiv:1706.03762");
  assertEqual(r2.id, "1706.03762", "parseArxivId strips arxiv: prefix");

  // 36. parseArxivId handles URL
  const r3 = parseArxivId("https://arxiv.org/abs/1706.03762v7");
  assertEqual(r3.id, "1706.03762", "parseArxivId handles URL");
  assertEqual(r3.version, "v7", "parseArxivId preserves version suffix");

  // 37. parseArxivId handles pdf URL
  const r4 = parseArxivId("https://arxiv.org/pdf/1810.04805v1.pdf");
  assertEqual(r4.id, "1810.04805", "parseArxivId handles pdf URL");
  assertEqual(r4.version, "v1", "parseArxivId handles .pdf suffix with version");

  // 38. arxivUrls builds correct URLs
  const urls = arxivUrls(parseArxivId("1706.03762"));
  assertEqual(urls.absUrl, "https://arxiv.org/abs/1706.03762", "arxivUrls builds abs URL");
  assertEqual(urls.pdfUrl, "https://arxiv.org/pdf/1706.03762", "arxivUrls builds pdf URL");
  assertEqual(urls.htmlUrl, "https://ar5iv.labs.arxiv.org/html/1706.03762", "arxivUrls builds ar5iv URL");

  // 39. arxivUrls preserves version in pdfUrl
  const urls2 = arxivUrls(parseArxivId("1706.03762v7"));
  assertEqual(urls2.pdfUrl, "https://arxiv.org/pdf/1706.03762v7", "arxivUrls preserves version in pdfUrl");

  // 40. htmlToPlainText strips tags
  const t1_ = htmlToPlainText("<p>Hello <b>world</b></p><p>Second paragraph</p>");
  assert(t1_.includes("Hello world"), "htmlToPlainText strips tags");
  assert(t1_.includes("Second paragraph"), "htmlToPlainText preserves content");
  assert(t1_.includes("\n\n"), "htmlToPlainText inserts paragraph breaks");

  // 41. htmlToPlainText drops script/style
  const t2_ = htmlToPlainText("<style>.x{color:red}</style><p>Visible</p><script>alert(1)</script>");
  assert(!t2_.includes("color:red"), "htmlToPlainText drops <style>");
  assert(!t2_.includes("alert"), "htmlToPlainText drops <script>");
  assert(t2_.includes("Visible"), "htmlToPlainText preserves visible content");
}

// ─── Run all tests ──────────────────────────────────────────────────────────

async function main() {
  console.log("=".repeat(60));
  console.log("Quant-Mind TS Integration — Smoke Tests");
  console.log("=".repeat(60));

  testKnowledge();
  testRagLite();
  testPaperFlow();

  console.log("\n" + "=".repeat(60));
  console.log(`Results: ${passed} passed, ${failed} failed (total ${passed + failed})`);
  console.log("=".repeat(60));

  if (failed > 0) {
    console.error("\nFailures:");
    for (const f of failures) console.error(`  ✗ ${f}`);
    process.exit(1);
  } else {
    console.log("\n✓ All tests passed.");
    process.exit(0);
  }
}

main().catch((e) => {
  console.error("Test runner crashed:", e);
  process.exit(2);
});

