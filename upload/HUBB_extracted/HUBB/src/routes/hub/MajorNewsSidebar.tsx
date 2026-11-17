"use client";

// ═══════════════════════════════════════════════════════════════════════════
// MajorNewsSidebar — 5 latest headlines + CITED IN attribution
// ═══════════════════════════════════════════════════════════════════════════
// HUB-MOCKUP-STRUCTURE-CREAM — Change 6. Renders the 5 most-recent news items
// from the macro snapshot's `news` field (already fetched by HubPage and
// passed as the `macro` prop). Each item shows:
//
//   • Headline (serif, line-clamp-1) — clickable link if `link` is set
//   • Source · time sub-line
//   • "CITED IN: {pattern_name}" attribution if any pattern in the AI brief
//     references the same headline (matched by URL or title substring)
//
// The CITED IN attribution makes the news panel a useful "audit trail" —
// users can see at a glance which headlines the AI synthesis actually used
// vs. which ones are background context.
//
// Compact rows (~40–50px each) so the panel stays scannable in the right
// rail. Cream theme — `var(--paper)` background, `var(--rule)` borders.
// ═══════════════════════════════════════════════════════════════════════════

import { useMemo } from "react";
import type { MacroData, NewsItem } from "@/types/quant-macro";
import type { AiBriefSubset } from "@/routes/hub/DataChecksPanel";

// ─── Types ─────────────────────────────────────────────────────────────────

interface BriefPattern {
  type?: string;
  title: string;
  description?: string;
  evidence?: string[];
  implications?: string;
}

// Brief shape — we only read .patterns[].evidence + .title + .description +
// .implications. Inline-type so we don't have to import the full MarketOutlook
// AiBriefItem (which would create a circular import).
interface BriefForCitedIn extends AiBriefSubset {
  patterns?: BriefPattern[];
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function fmtRelativeShort(iso?: string): string {
  if (!iso) return "—";
  try {
    const d = new Date(iso).getTime();
    if (isNaN(d)) return "—";
    const diffMs = Date.now() - d;
    const diffMin = Math.round(diffMs / 60000);
    if (diffMin < 1) return "now";
    if (diffMin < 60) return `${diffMin}m`;
    const diffHr = Math.round(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h`;
    return `${Math.round(diffHr / 24)}d`;
  } catch {
    return "—";
  }
}

function headlineNorm(s: string | undefined | null): string {
  if (!s) return "";
  // Normalize for substring match: lowercase, strip non-alphanumerics, collapse whitespace.
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, 80); // Only the first 80 chars — headlines often share leads but diverge later.
}

// Find the first pattern (if any) whose title / description / evidence /
// implications mention the news headline's title or URL. We do a
// bidirectional substring match (pattern haystack contains headline-lead OR
// headline-lead contains a distinctive pattern token).
function findCitingPattern(news: NewsItem, brief: BriefForCitedIn | null): BriefPattern | null {
  if (!brief?.patterns || brief.patterns.length === 0) return null;
  const lead = headlineNorm(news.title);
  const url = (news.url ?? news.link ?? "").toLowerCase();
  if (!lead && !url) return null;
  for (const p of brief.patterns) {
    const haystack = headlineNorm(
      [p.title ?? "", p.description ?? "", p.implications ?? "", ...(p.evidence ?? [])].join(" ")
    );
    if (!haystack) continue;
    // Headline-lead appears in the pattern's text → strong match.
    if (lead && lead.length > 12 && haystack.includes(lead.slice(0, 40))) return p;
    // OR: the pattern's title appears in the news headline (reverse match).
    const pTitle = headlineNorm(p.title);
    if (pTitle && pTitle.length > 8 && lead.includes(pTitle.slice(0, 30))) return p;
    // OR: the news URL appears in the pattern's evidence text.
    if (url) {
      const evStr = (p.evidence ?? []).join(" ").toLowerCase();
      if (evStr.includes(url)) return p;
    }
  }
  return null;
}

// ─── Component ──────────────────────────────────────────────────────────────

export function MajorNewsSidebar({
  macro,
  brief,
}: {
  macro: (MacroData & { _source?: string }) | null;
  brief: BriefForCitedIn | null;
}) {
  // Pick the 5 most-recent items from macro.news.
  const news: NewsItem[] = useMemo(() => {
    const items = macro?.news ?? [];
    // Stable sort by publishedAt desc (newest first); fall back to original
    // order if pub date is missing or unparseable.
    const sortable = [...items].map((n, idx) => ({
      n,
      idx,
      ts: new Date(n.publishedAt ?? n.pub ?? "").getTime(),
    }));
    sortable.sort((a, b) => {
      if (isNaN(a.ts) && isNaN(b.ts)) return a.idx - b.idx;
      if (isNaN(a.ts)) return 1;
      if (isNaN(b.ts)) return -1;
      return b.ts - a.ts;
    });
    return sortable.slice(0, 5).map((x) => x.n);
  }, [macro?.news]);

  if (news.length === 0) {
    return (
      <div className="rounded-lg border border-[var(--rule)] bg-[var(--paper)] p-3.5 space-y-2">
        <div className="flex items-baseline justify-between gap-2">
          <span className="pepy-label">Major news</span>
          <span className="pepy-label" style={{ opacity: 0.6 }}>
            from Quant Macro
          </span>
        </div>
        <p className="text-[11px] text-[var(--ink-2)] italic">
          No news items in the macro snapshot — run the macro pipeline to load the latest RSS crawl.
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-[var(--rule)] bg-[var(--paper)] p-3.5 space-y-2.5">
      {/* Header */}
      <div className="flex items-baseline justify-between gap-2 flex-wrap">
        <span className="pepy-label">Major news</span>
        <span className="pepy-label" style={{ opacity: 0.6 }}>
          from Quant Macro · {news.length} of {macro?.news?.length ?? 0} surfaced
        </span>
      </div>

      {/* 5 most-recent items */}
      <ul className="space-y-2.5">
        {news.map((n, i) => {
          const citingPattern = findCitingPattern(n, brief);
          const source = n.source ?? n.source_name ?? "—";
          const time = n.relative_time ?? fmtRelativeShort(n.publishedAt ?? n.pub);
          const headline = n.title ?? "(no headline)";
          const link = n.url ?? n.link;
          return (
            <li key={i} className="flex items-start gap-2 min-w-0">
              {/* Sentiment dot (if available) */}
              {n.sentiment != null && (
                <span
                  className="inline-block w-1.5 h-1.5 rounded-full shrink-0 mt-1.5"
                  style={{
                    background:
                      typeof n.sentiment === "string"
                        ? n.sentiment.toLowerCase().includes("bull")
                          ? "var(--stem)"
                          : n.sentiment.toLowerCase().includes("bear")
                          ? "var(--loss)"
                          : "var(--ink-2)"
                        : "var(--ink-2)",
                  }}
                  aria-hidden
                />
              )}
              <div className="flex-1 min-w-0 space-y-0.5">
                {/* Headline */}
                {link ? (
                  <a
                    href={link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[12px] leading-snug text-[var(--ink)] font-serif line-clamp-1 hover:underline"
                  >
                    {headline}
                  </a>
                ) : (
                  <p className="text-[12px] leading-snug text-[var(--ink)] font-serif line-clamp-1">
                    {headline}
                  </p>
                )}
                {/* Sub-line: source · time · impact */}
                <div className="flex items-baseline gap-1.5 text-[10px] text-[var(--ink-2)]">
                  <span className="font-mono">{source}</span>
                  <span aria-hidden>·</span>
                  <span className="font-mono">{time}</span>
                  {n.impact && (
                    <>
                      <span aria-hidden>·</span>
                      <span
                        className="uppercase"
                        style={{
                          color:
                            (n.impact ?? "").toLowerCase() === "high"
                              ? "var(--loss)"
                              : (n.impact ?? "").toLowerCase() === "medium"
                              ? "var(--copper)"
                              : "var(--ink-2)",
                          letterSpacing: "0.06em",
                        }}
                      >
                        {n.impact}
                      </span>
                    </>
                  )}
                </div>
                {/* CITED IN attribution (only if matched) */}
                {citingPattern && (
                  <div className="text-[10px]" style={{ color: "var(--copper)", letterSpacing: "0.04em" }}>
                    <span style={{ opacity: 0.7 }}>CITED IN:</span>{" "}
                    <span className="font-mono">{citingPattern.title}</span>
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export default MajorNewsSidebar;
