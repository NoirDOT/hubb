// ─────────────────────────────────────────────────────────────────────────────
// /api/quant-mind/export
// ─────────────────────────────────────────────────────────────────────────────
// Unified bulk-export endpoint. One route, four output shapes:
//
//   ?format=csv&type=ideas         → text/csv (ideas table)
//   ?format=csv&type=backtests     → text/csv (backtest runs table)
//   ?format=json&type=sources      → application/json (full source catalog)
//   ?format=json&type=ideas        → application/json (full ideas array)
//   ?format=pdf&type=weekly_report → application/pdf (4-page weekly summary)
//
// Every response carries `Content-Disposition: attachment; filename="..."`
// so the browser saves the file rather than rendering it inline. The
// frontend (ExportMenu component) just navigates to this URL — no fetch /
// blob plumbing required.
//
// CSV quoting follows RFC 4180: fields containing a comma, double-quote, or
// newline are wrapped in double quotes and any internal `"` is escaped as `""`.
//
// PDF generation uses `pdf-lib` (added as a project dependency). The PDF
// skill at skills/pdf/SKILL.md is primarily Python+Playwright based and
// can't be invoked from a Next.js route handler. `pdfkit` was tried first
// but its runtime font-file lookup (`__dirname`-relative) breaks under
// Turbopack's bundler path resolution — it ends up looking for
// `/ROOT/node_modules/pdfkit/js/data/Helvetica.afm` which doesn't exist.
// `pdf-lib` ships with the standard PDF Helvetica/Times/Courier fonts
// embedded, so no external file lookups are needed.
// ─────────────────────────────────────────────────────────────────────────────

import { NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { getAllIdeas } from "@/lib/quant-mind/persist";
import { listAllBacktests, type BacktestRow } from "@/lib/quant-mind/idea-backtest-persist";
import {
  ALL_SOURCES,
  getSourceCatalogStats,
  SOURCE_CATEGORY_LABELS,
} from "@/lib/quant-mind/sources";
import { db } from "@/lib/db";
import type { QmTradingIdea } from "@/types/quant-mind";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// ─── helpers ─────────────────────────────────────────────────────────────────

function todayStamp(): string {
  // YYYY-MM-DD, in UTC — keeps filenames stable across server timezones.
  return new Date().toISOString().slice(0, 10);
}

function attachmentHeaders(filename: string, contentType: string): Headers {
  const h = new Headers();
  h.set("Content-Type", contentType);
  // Force download with the suggested filename. The double-quotes around the
  // filename are required by RFC 6266 so browsers handle spaces/special chars.
  h.set("Content-Disposition", `attachment; filename="${filename}"`);
  h.set("Cache-Control", "no-store");
  return h;
}

/**
 * RFC-4180 CSV field escaper.
 *
 *   • If the field contains a comma, double-quote, newline, or carriage
 *     return, wrap it in double-quotes and double any internal double-quotes.
 *   • Numbers / booleans are stringified first.
 *   • `null` / `undefined` → empty string (so the CSV cell is empty).
 */
function csvField(value: unknown): string {
  if (value === null || value === undefined) return "";
  let s: string;
  if (typeof value === "string") {
    s = value;
  } else if (typeof value === "number" || typeof value === "boolean") {
    s = String(value);
  } else if (value instanceof Date) {
    s = value.toISOString();
  } else {
    // Arrays / objects → JSON string (already quote-safe inside CSV when
    // wrapped by csvRow below).
    try {
      s = JSON.stringify(value);
    } catch {
      s = String(value);
    }
  }
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function csvRow(fields: unknown[]): string {
  return fields.map(csvField).join(",");
}

// ─── CSV builders ────────────────────────────────────────────────────────────

function buildIdeasCsv(ideas: QmTradingIdea[]): string {
  const header = [
    "id",
    "title",
    "idea_type",
    "confidence",
    "time_horizon",
    "asset_classes",
    "backtest_status",
    "created_at",
  ];
  const lines = [header.join(",")];
  for (const i of ideas) {
    lines.push(
      csvRow([
        i.id,
        i.title,
        i.idea_type,
        i.confidence,
        i.time_horizon,
        i.asset_classes,
        i.backtest_status,
        // BATCH-QMIND-3 fix: was `i.createdAt` (camelCase) but QmTradingIdea
        // rows from persist.getAllIdeas() use `created_at` (snake_case).
        // The CSV's created_at column was always empty.
        i.created_at ?? i.createdAt ?? "",
      ])
    );
  }
  return lines.join("\n");
}

function buildBacktestsCsv(rows: BacktestRow[]): string {
  const header = [
    "id",
    "idea_id",
    "idea_title",
    "matched_strategy",
    "match_confidence",
    "verdict",
    "sharpe",
    "total_return",
    "max_drawdown",
    "win_rate",
    "total_trades",
    "created_at",
  ];
  const lines = [header.join(",")];
  for (const r of rows) {
    lines.push(
      csvRow([
        r.id,
        r.ideaId,
        r.ideaTitle,
        r.matchedStrategy,
        r.matchConfidence,
        r.verdict,
        r.sharpeRatio,
        r.totalReturn,
        r.maxDrawdown,
        r.winRate,
        r.totalTrades,
        r.createdAt,
      ])
    );
  }
  return lines.join("\n");
}

// ─── PDF builder (pdf-lib, A4 portrait) ──────────────────────────────────────
//
// 4 pages:
//   1. Cover — title, generated date, summary-stats table.
//   2. Top 10 ideas by confidence.
//   3. Top 10 backtests by Sharpe.
//   4. Macro regime summary (latest snapshot).
//
// pdf-lib doesn't ship a table primitive, so we render cells manually:
// drawRectangle for the background + borders, drawText for the content.
// Standard Helvetica is used (built into every PDF reader, no embedding).

const A4_WIDTH = 595.28; // PDF points (1/72 inch)
const A4_HEIGHT = 841.89;
const PAGE_MARGIN = 50;

// Colors (RGB 0-1 tuples).
const COLOR_INK = rgb(0.06, 0.10, 0.16); // slate-900
const COLOR_MUTED = rgb(0.39, 0.45, 0.55); // slate-500
const COLOR_HEADER_BG = rgb(0.94, 0.96, 0.98); // slate-100
const COLOR_ZEBRA_BG = rgb(0.97, 0.98, 0.99); // slate-50
const COLOR_BORDER = rgb(0.80, 0.83, 0.88); // slate-300

interface PdfTableOpts {
  page: ReturnType<PDFDocument["addPage"]>;
  font: Awaited<ReturnType<PDFDocument["embedFont"]>>;
  boldFont: Awaited<ReturnType<PDFDocument["embedFont"]>>;
  columns: { header: string; width: number }[];
  rows: string[][];
  /** Starting y position (from top of page, measured from page top). */
  startY: number;
}

/**
 * Render a simple table on a PDF page. Coordinates use pdf-lib's bottom-left
 * origin (so we draw from `startY` downward by subtracting from the page
 * height to convert from top-down positioning).
 *
 * Returns the y position (top-down) where the table ended, so callers can
 * chain more content below if needed.
 */
function drawTable({
  page,
  font,
  boldFont,
  columns,
  rows,
  startY,
}: PdfTableOpts): number {
  const tableX = PAGE_MARGIN;
  const tableWidth = columns.reduce((s, c) => s + c.width, 0);
  const headerHeight = 20;
  const rowHeight = 18;

  // Convert top-down Y to pdf-lib's bottom-up Y.
  const topY = A4_HEIGHT - startY;
  let cursorY = topY; // top edge of the next row to draw

  // Header row background
  page.drawRectangle({
    x: tableX,
    y: cursorY - headerHeight,
    width: tableWidth,
    height: headerHeight,
    color: COLOR_HEADER_BG,
  });

  // Header text
  let x = tableX;
  for (const col of columns) {
    page.drawText(truncate(boldFont, col.header, col.width - 8), {
      x: x + 4,
      y: cursorY - headerHeight + 6,
      size: 9,
      font: boldFont,
      color: COLOR_INK,
    });
    x += col.width;
  }
  cursorY -= headerHeight;

  // Body rows
  for (let rIdx = 0; rIdx < rows.length; rIdx++) {
    const row = rows[rIdx];

    // Zebra fill
    if (rIdx % 2 === 1) {
      page.drawRectangle({
        x: tableX,
        y: cursorY - rowHeight,
        width: tableWidth,
        height: rowHeight,
        color: COLOR_ZEBRA_BG,
      });
    }

    x = tableX;
    for (let i = 0; i < columns.length; i++) {
      page.drawText(truncate(font, String(row[i] ?? ""), columns[i].width - 8), {
        x: x + 4,
        y: cursorY - rowHeight + 5,
        size: 9,
        font,
        color: COLOR_INK,
      });
      x += columns[i].width;
    }
    cursorY -= rowHeight;
  }

  // Outer border
  page.drawRectangle({
    x: tableX,
    y: cursorY,
    width: tableWidth,
    height: topY - cursorY,
    borderColor: COLOR_BORDER,
    borderWidth: 0.5,
  });

  // Vertical column separators
  let vx = tableX;
  for (let i = 0; i < columns.length - 1; i++) {
    vx += columns[i].width;
    page.drawLine({
      start: { x: vx, y: topY },
      end: { x: vx, y: cursorY },
      thickness: 0.5,
      color: COLOR_BORDER,
    });
  }

  // Convert cursorY (bottom-up) back to top-down Y for return value.
  return A4_HEIGHT - cursorY;
}

/**
 * Truncate `text` to fit within `maxWidth` (in PDF points) using the given
 * font at size 9. Adds an ellipsis if truncated. pdf-lib doesn't ship a
 * string-measuring helper that's safe for non-WinAnsi chars, so we measure
 * character-by-character with `font.widthOfTextAtSize`.
 */
function truncate(
  font: Awaited<ReturnType<PDFDocument["embedFont"]>>,
  text: string,
  maxWidth: number,
  size = 9
): string {
  if (!text) return "";
  const ellipsis = "…";
  try {
    const fullWidth = font.widthOfTextAtSize(text, size);
    if (fullWidth <= maxWidth) return text;
    const ellipsisWidth = font.widthOfTextAtSize(ellipsis, size);
    let truncated = "";
    for (const ch of text) {
      const candidate = truncated + ch;
      if (
        font.widthOfTextAtSize(candidate, size) + ellipsisWidth >
        maxWidth
      ) {
        return truncated + ellipsis;
      }
      truncated = candidate;
    }
    return truncated;
  } catch {
    // Font measurement can throw for non-encodable characters. Fall back
    // to a naive length-based truncation so we never crash the PDF build.
    const maxChars = Math.max(1, Math.floor(maxWidth / 5));
    return text.length > maxChars ? text.slice(0, maxChars - 1) + "…" : text;
  }
}

interface WeeklyReportData {
  generatedAt: string;
  ideas: QmTradingIdea[];
  backtests: BacktestRow[];
  articlesCount: number;
  sourcesCount: number;
  reportsCount: number;
  passedCount: number;
  failedCount: number;
  macro: {
    regimeLabel: string | null;
    vix: number | null;
    hyOas: number | null;
    generatedAt: Date | null;
  } | null;
}

async function buildWeeklyReportPdf(data: WeeklyReportData): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const boldFont = await doc.embedFont(StandardFonts.HelveticaBold);
  const italicFont = await doc.embedFont(StandardFonts.HelveticaOblique);

  const contentWidth = A4_WIDTH - PAGE_MARGIN * 2;

  // ── Page 1: Cover + summary stats ──────────────────────────────────────────
  const page1 = doc.addPage([A4_WIDTH, A4_HEIGHT]);
  page1.drawText("Quant Mind", {
    x: PAGE_MARGIN,
    y: A4_HEIGHT - 80,
    size: 24,
    font: boldFont,
    color: COLOR_INK,
  });
  page1.drawText("Weekly Report", {
    x: PAGE_MARGIN,
    y: A4_HEIGHT - 105,
    size: 14,
    font,
    color: COLOR_MUTED,
  });
  page1.drawText(`Generated: ${data.generatedAt}`, {
    x: PAGE_MARGIN,
    y: A4_HEIGHT - 125,
    size: 10,
    font,
    color: COLOR_MUTED,
  });

  // Horizontal rule under the header.
  page1.drawLine({
    start: { x: PAGE_MARGIN, y: A4_HEIGHT - 140 },
    end: { x: A4_WIDTH - PAGE_MARGIN, y: A4_HEIGHT - 140 },
    thickness: 1,
    color: COLOR_BORDER,
  });

  page1.drawText("Summary Statistics", {
    x: PAGE_MARGIN,
    y: A4_HEIGHT - 165,
    size: 12,
    font: boldFont,
    color: COLOR_INK,
  });

  const statsRows: string[][] = [
    ["Ideas", String(data.ideas.length)],
    ["Backtests", String(data.backtests.length)],
    ["Articles", String(data.articlesCount)],
    ["Sources", String(data.sourcesCount)],
    ["Reports", String(data.reportsCount)],
    ["Passed backtests", String(data.passedCount)],
    ["Failed backtests", String(data.failedCount)],
  ];

  drawTable({
    page: page1,
    font,
    boldFont,
    startY: 185,
    columns: [
      { header: "Metric", width: Math.floor(contentWidth * 0.6) },
      { header: "Value", width: Math.floor(contentWidth * 0.4) },
    ],
    rows: statsRows,
  });

  // ── Page 2: Top ideas by confidence ────────────────────────────────────────
  const page2 = doc.addPage([A4_WIDTH, A4_HEIGHT]);
  page2.drawText("Top Ideas by Confidence", {
    x: PAGE_MARGIN,
    y: A4_HEIGHT - 60,
    size: 16,
    font: boldFont,
    color: COLOR_INK,
  });
  page2.drawText("Top 10 trading ideas ranked by extraction confidence", {
    x: PAGE_MARGIN,
    y: A4_HEIGHT - 80,
    size: 10,
    font,
    color: COLOR_MUTED,
  });

  const topIdeas = [...data.ideas]
    .sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0))
    .slice(0, 10);

  const ideaColW = {
    title: Math.floor(contentWidth * 0.4),
    type: Math.floor(contentWidth * 0.22),
    conf: Math.floor(contentWidth * 0.16),
    status: Math.floor(contentWidth * 0.22),
  };
  drawTable({
    page: page2,
    font,
    boldFont,
    startY: 110,
    columns: [
      { header: "Title", width: ideaColW.title },
      { header: "Type", width: ideaColW.type },
      { header: "Confidence", width: ideaColW.conf },
      { header: "Backtest", width: ideaColW.status },
    ],
    rows: topIdeas.map((i) => [
      i.title ?? '',
      String(i.idea_type ?? ''),
      (i.confidence ?? 0).toFixed(3),
      String(i.backtest_status ?? ''),
    ]) as string[][],
  });

  if (topIdeas.length === 0) {
    page2.drawText("No ideas found.", {
      x: PAGE_MARGIN,
      y: A4_HEIGHT - 130,
      size: 10,
      font: italicFont,
      color: COLOR_MUTED,
    });
  }

  // ── Page 3: Top backtests by Sharpe ────────────────────────────────────────
  const page3 = doc.addPage([A4_WIDTH, A4_HEIGHT]);
  page3.drawText("Top Backtests by Sharpe", {
    x: PAGE_MARGIN,
    y: A4_HEIGHT - 60,
    size: 16,
    font: boldFont,
    color: COLOR_INK,
  });
  page3.drawText("Top 10 idea-backtest runs ranked by Sharpe ratio", {
    x: PAGE_MARGIN,
    y: A4_HEIGHT - 80,
    size: 10,
    font,
    color: COLOR_MUTED,
  });

  const topBts = [...data.backtests]
    .sort((a, b) => b.sharpeRatio - a.sharpeRatio)
    .slice(0, 10);

  const btColW = {
    title: Math.floor(contentWidth * 0.32),
    strat: Math.floor(contentWidth * 0.24),
    sharpe: Math.floor(contentWidth * 0.14),
    ret: Math.floor(contentWidth * 0.16),
    verdict: Math.floor(contentWidth * 0.14),
  };
  drawTable({
    page: page3,
    font,
    boldFont,
    startY: 110,
    columns: [
      { header: "Idea Title", width: btColW.title },
      { header: "Strategy", width: btColW.strat },
      { header: "Sharpe", width: btColW.sharpe },
      { header: "Return", width: btColW.ret },
      { header: "Verdict", width: btColW.verdict },
    ],
    rows: topBts.map((b) => [
      b.ideaTitle,
      b.matchedStrategy,
      b.sharpeRatio.toFixed(2),
      (b.totalReturn * 100).toFixed(1) + "%",
      b.verdict,
    ]),
  });

  if (topBts.length === 0) {
    page3.drawText("No backtest runs found.", {
      x: PAGE_MARGIN,
      y: A4_HEIGHT - 130,
      size: 10,
      font: italicFont,
      color: COLOR_MUTED,
    });
  }

  // ── Page 4: Macro regime summary ───────────────────────────────────────────
  const page4 = doc.addPage([A4_WIDTH, A4_HEIGHT]);
  page4.drawText("Macro Regime Summary", {
    x: PAGE_MARGIN,
    y: A4_HEIGHT - 60,
    size: 16,
    font: boldFont,
    color: COLOR_INK,
  });
  page4.drawText("Latest macro snapshot from the Quant Macro engine", {
    x: PAGE_MARGIN,
    y: A4_HEIGHT - 80,
    size: 10,
    font,
    color: COLOR_MUTED,
  });

  const macroRows: string[][] = data.macro
    ? [
        ["Regime Label", data.macro.regimeLabel ?? "—"],
        ["VIX", data.macro.vix !== null ? data.macro.vix.toFixed(2) : "—"],
        ["HY OAS", data.macro.hyOas !== null ? data.macro.hyOas.toFixed(2) : "—"],
        [
          "Generated At",
          data.macro.generatedAt
            ? data.macro.generatedAt.toISOString()
            : "—",
        ],
      ]
    : [["Status", "No macro snapshot available"]];

  drawTable({
    page: page4,
    font,
    boldFont,
    startY: 110,
    columns: [
      { header: "Field", width: Math.floor(contentWidth * 0.4) },
      { header: "Value", width: Math.floor(contentWidth * 0.6) },
    ],
    rows: macroRows,
  });

  // Footer page numbers on every page
  const pages = doc.getPages();
  pages.forEach((p, idx) => {
    p.drawText(`Page ${idx + 1} of ${pages.length}`, {
      x: PAGE_MARGIN,
      y: 30,
      size: 8,
      font,
      color: COLOR_MUTED,
    });
  });

  // Set document metadata.
  doc.setTitle("Quant Mind — Weekly Report");
  doc.setAuthor("Quant Mind");
  doc.setSubject(`Weekly summary generated ${data.generatedAt}`);
  doc.setCreator("quant-mind export endpoint");
  doc.setProducer("pdf-lib");

  const bytes = await doc.save();
  return Buffer.from(bytes);
}

// ─── route handler ───────────────────────────────────────────────────────────

export async function GET(request: Request) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  const url = new URL(request.url);
  const format = url.searchParams.get("format") || "";
  const type = url.searchParams.get("type") || "";
  // filters is opaque for now — passed through for forward-compat.
  const filters = url.searchParams.get("filters") || undefined;

  const validFormats = ["csv", "json", "pdf"];
  const validTypes = ["ideas", "backtests", "sources", "weekly_report"];

  if (!validFormats.includes(format) || !validTypes.includes(type)) {
    return NextResponse.json(
      {
        error:
          "Invalid query params. Expected format=csv|json|pdf and type=ideas|backtests|sources|weekly_report.",
        received: { format, type },
      },
      { status: 400 }
    );
  }

  const stamp = todayStamp();

  // ─── CSV: ideas ────────────────────────────────────────────────────────────
  if (format === "csv" && type === "ideas") {
    let ideas: QmTradingIdea[] = [];
    try {
      ideas = await getAllIdeas();
    } catch (e) {
      console.error("[export] getAllIdeas failed:", e);
    }
    const csv = buildIdeasCsv(ideas);
    return new Response(csv, {
      status: 200,
      headers: attachmentHeaders(
        `quantmind-ideas-${stamp}.csv`,
        "text/csv; charset=utf-8"
      ),
    });
  }

  // ─── CSV: backtests ────────────────────────────────────────────────────────
  if (format === "csv" && type === "backtests") {
    let rows: BacktestRow[] = [];
    try {
      rows = await listAllBacktests();
    } catch (e) {
      console.error("[export] listAllBacktests failed:", e);
    }
    const csv = buildBacktestsCsv(rows);
    return new Response(csv, {
      status: 200,
      headers: attachmentHeaders(
        `quantmind-backtests-${stamp}.csv`,
        "text/csv; charset=utf-8"
      ),
    });
  }

  // ─── JSON: sources ─────────────────────────────────────────────────────────
  if (format === "json" && type === "sources") {
    const stats = getSourceCatalogStats();
    const payload = {
      generated_at: new Date().toISOString(),
      stats,
      category_labels: SOURCE_CATEGORY_LABELS,
      sources: ALL_SOURCES.map((s) => ({
        name: s.name,
        url: s.url,
        type: s.type,
        category: s.category,
        category_label: SOURCE_CATEGORY_LABELS[s.category],
        description: s.description,
        priority: s.priority,
        rss_feed: s.rss_feed,
        has_rss: s.has_rss,
        functional: s.functional,
        functional_note: s.functional_note,
        items_found: s.items_found,
        last_tested_at: s.last_tested_at,
      })),
      filters: filters ?? null,
    };
    const body = JSON.stringify(payload, null, 2);
    return new Response(body, {
      status: 200,
      headers: attachmentHeaders(
        `quantmind-sources-${stamp}.json`,
        "application/json; charset=utf-8"
      ),
    });
  }

  // ─── JSON: ideas (full records) ────────────────────────────────────────────
  if (format === "json" && type === "ideas") {
    let ideas: QmTradingIdea[] = [];
    try {
      ideas = await getAllIdeas();
    } catch (e) {
      console.error("[export] getAllIdeas failed:", e);
    }
    const payload = {
      generated_at: new Date().toISOString(),
      count: ideas.length,
      filters: filters ?? null,
      ideas,
    };
    const body = JSON.stringify(payload, null, 2);
    return new Response(body, {
      status: 200,
      headers: attachmentHeaders(
        `quantmind-ideas-${stamp}.json`,
        "application/json; charset=utf-8"
      ),
    });
  }

  // ─── PDF: weekly report ────────────────────────────────────────────────────
  if (format === "pdf" && type === "weekly_report") {
    // Gather all source data in parallel — failures degrade gracefully
    // (empty arrays / nulls) rather than failing the whole export.
    const [ideas, backtests, articlesCount, reportsCount, macroRow] =
      await Promise.all([
        getAllIdeas().catch(() => [] as QmTradingIdea[]),
        listAllBacktests().catch(() => [] as BacktestRow[]),
        db.qmArticle.count().catch(() => 0),
        db.qmReport.count().catch(() => 0),
        db.qmMacroSnapshot
          .findUnique({ where: { id: "current" } })
          .catch(() => null),
      ]);

    const passedCount = backtests.filter((b) => b.verdict === "passed").length;
    const failedCount = backtests.filter((b) => b.verdict === "failed").length;

    const macro = macroRow
      ? {
          regimeLabel: macroRow.regimeLabel,
          vix: macroRow.vix,
          hyOas: macroRow.hyOas,
          generatedAt: macroRow.generatedAt,
        }
      : null;

    let pdfBuffer: Buffer;
    try {
      pdfBuffer = await buildWeeklyReportPdf({
        generatedAt: new Date().toISOString(),
        ideas,
        backtests,
        articlesCount,
        sourcesCount: ALL_SOURCES.length,
        reportsCount,
        passedCount,
        failedCount,
        macro,
      });
    } catch (e) {
      console.error("[export] PDF build failed:", e);
      return NextResponse.json(
        {
          error: "PDF generation failed",
          detail: e instanceof Error ? e.message : String(e),
        },
        { status: 500 }
      );
    }

    return new Response(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: attachmentHeaders(
        `quantmind-weekly-${stamp}.pdf`,
        "application/pdf"
      ),
    });
  }

  // Should be unreachable because of the validation above — but keep TS happy.
  return NextResponse.json(
    { error: "Unhandled format/type combination", format, type },
    { status: 400 }
  );
}
