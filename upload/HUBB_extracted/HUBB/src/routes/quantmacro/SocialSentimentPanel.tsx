"use client";

// ── SocialSentimentPanel ───────────────────────────────────────────────────
//
// Standalone social-media sentiment panel (NOT in the composite — A/B test
// signal vs the Fear & Greed pillar). Fetches from
//   GET /api/quant-macro/social-sentiment
//
// UI sections:
//   - Overall sentiment gauge (-1..+1) with bullish/bearish/neutral split
//   - Per-currency breakdown (8 currencies, sentiment tag per row)
//   - Sources strip (so the user can see which platforms are active)
//   - Top 10 bullish + Top 10 bearish posts (with platform icon, author,
//     text, matched keywords)

import { useCallback, useEffect, useState } from "react";
import {
  RefreshCw,
  TrendingUp,
  TrendingDown,
  Minus,
  MessageCircle,
  ExternalLink,
  Twitter,
  Newspaper,
  Activity,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface SentimentPost {
  platform: "reddit" | "stocktwits" | "twitter" | "forexfactory" | "tradingview";
  author: string;
  text: string;
  url?: string;
  sentiment: "bullish" | "bearish" | "neutral";
  matched_keywords: string[];
  engagement: number;
  currency?: string;
  timestamp?: string;
}

interface PerCurrency {
  currency: string;
  score: number;
  mentions: number;
  sentiment: "bullish" | "bearish" | "neutral";
}

interface Source {
  platform: string;
  posts: number;
}

interface SocialSentimentResult {
  overall: {
    score: number;
    bullishPct: number;
    bearishPct: number;
    neutralPct: number;
  } | null;
  perCurrency: PerCurrency[];
  topBullish: SentimentPost[];
  topBearish: SentimentPost[];
  sources: Source[];
  generatedAt: string;
  errors: string[];
  error?: string;
}

const PLATFORM_ICONS: Record<string, React.ReactNode> = {
  reddit: <MessageCircle className="h-3.5 w-3.5" />,
  stocktwits: <Activity className="h-3.5 w-3.5" />,
  twitter: <Twitter className="h-3.5 w-3.5" />,
  forexfactory: <Newspaper className="h-3.5 w-3.5" />,
  tradingview: <TrendingUp className="h-3.5 w-3.5" />,
};

function SentimentIcon({ s }: { s: "bullish" | "bearish" | "neutral" }) {
  if (s === "bullish") return <TrendingUp className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />;
  if (s === "bearish") return <TrendingDown className="h-3.5 w-3.5 text-red-600 dark:text-red-400" />;
  return <Minus className="h-3.5 w-3.5 text-muted-foreground" />;
}

function fmtPct(x: number): string {
  return `${Math.round(x * 100)}%`;
}

function PostCard({ post }: { post: SentimentPost }) {
  return (
    <div className="border border-border bg-card p-3 flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="inline-flex items-center gap-1.5 text-muted-foreground">
          {PLATFORM_ICONS[post.platform] ?? <Activity className="h-3.5 w-3.5" />}
          {post.author}
        </span>
        <span
          className={cn(
            "inline-flex items-center gap-1 text-[10px] uppercase tracking-wider px-1.5 py-0.5 border",
            post.sentiment === "bullish"
              ? "border-emerald-500/40 text-emerald-600 dark:text-emerald-400"
              : post.sentiment === "bearish"
                ? "border-red-500/40 text-red-600 dark:text-red-400"
                : "border-border text-muted-foreground",
          )}
        >
          <SentimentIcon s={post.sentiment} />
          {post.sentiment}
        </span>
      </div>
      <p className="text-xs text-foreground leading-relaxed line-clamp-3">{post.text}</p>
      <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
        {post.currency && (
          <span className="border border-border px-1.5 py-0.5 text-foreground font-bold tracking-wider">
            {post.currency}
          </span>
        )}
        {post.matched_keywords.slice(0, 4).map((k, i) => (
          <span key={i} className="border border-border px-1.5 py-0.5">
            {k}
          </span>
        ))}
        {post.engagement > 0 && (
          <span className="ml-auto">engagement: {post.engagement}</span>
        )}
        {post.url && (
          <a
            href={post.url}
            target="_blank"
            rel="noopener noreferrer"
            className="ml-1 inline-flex items-center gap-1 hover:text-foreground"
          >
            source <ExternalLink className="h-3 w-3" />
          </a>
        )}
      </div>
    </div>
  );
}

export function SocialSentimentPanel() {
  const [data, setData] = useState<SocialSentimentResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/quant-macro/social-sentiment", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as SocialSentimentResult;
      setData(json);
      if (json.error) setError(json.error);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  if (loading) {
    return (
      <div className="p-6 max-w-5xl">
        <div className="mb-6">
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
            Quant Macro
          </p>
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">Social Sentiment</h1>
        </div>
        <div className="flex items-center justify-center gap-2 border border-border bg-card py-12">
          <RefreshCw size={16} className="animate-spin text-muted-foreground" />
          <span className="text-sm text-muted-foreground">Fetching social posts…</span>
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="p-6 max-w-5xl">
        <div className="mb-6">
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
            Quant Macro
          </p>
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">Social Sentiment</h1>
        </div>
        <div className="border border-destructive/40 bg-destructive/5 p-4 text-center">
          <p className="text-sm text-foreground mb-2">Failed to load sentiment data.</p>
          <p className="text-xs text-muted-foreground mb-3">{error}</p>
          <Button onClick={loadData} size="sm" variant="outline">
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </Button>
        </div>
      </div>
    );
  }

  const overall = data.overall;
  const score = overall?.score ?? 0;
  const scorePct = Math.round(((score + 1) / 2) * 100); // -1..+1 → 0..100
  const overallTone =
    score > 0.05 ? "bullish" : score < -0.05 ? "bearish" : "neutral";
  const overallColor =
    overallTone === "bullish"
      ? "text-emerald-600 dark:text-emerald-400"
      : overallTone === "bearish"
        ? "text-red-600 dark:text-red-400"
        : "text-muted-foreground";

  // Detect the "all sources unreachable" state — every source returned an
  // error and the sources[] strip is empty (no posts were aggregated at all).
  // If at least ONE source worked (sources.length > 0), the banner stays
  // hidden — the user can still see meaningful partial data in that case.
  const allSourcesFailed = data.errors.length > 0 && data.sources.length === 0;

  // Build a per-platform posts map from data.sources for the errors footer.
  // { reddit: 25, forexfactory: 0, ... } — so we can show "reddit (25 posts)"
  // or "stocktwits (0 posts)" next to each platform's error block.
  const postsByPlatform: Record<string, number> = {};
  for (const s of data.sources) postsByPlatform[s.platform] = s.posts;

  // Detect the platform name from an error message prefix — each backend
  // source pushes errors with a known prefix ("reddit r/...", "stocktwits $...",
  // "forexfactory:", "tradingview:", "twitter:" / "twitter apify:").
  function platformOf(err: string): string {
    const lower = err.toLowerCase();
    if (lower.startsWith("reddit")) return "reddit";
    if (lower.startsWith("stocktwits")) return "stocktwits";
    if (lower.startsWith("forexfactory")) return "forexfactory";
    if (lower.startsWith("tradingview")) return "tradingview";
    if (lower.startsWith("twitter")) return "twitter";
    return "other";
  }

  // Group the errors by platform so the footer can render each platform's
  // errors under a header with a post-count badge.
  const errorsByPlatform: Record<string, string[]> = {};
  for (const e of data.errors) {
    const p = platformOf(e);
    if (!errorsByPlatform[p]) errorsByPlatform[p] = [];
    errorsByPlatform[p].push(e);
  }
  // Stable ordering — keep the order the backend declares sources in.
  const PLATFORM_ORDER = ["reddit", "stocktwits", "forexfactory", "tradingview", "twitter", "other"];
  const platformKeys = PLATFORM_ORDER.filter((p) => errorsByPlatform[p]);

  return (
    <div className="p-6 max-w-5xl space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
            Quant Macro
          </p>
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">Social Sentiment</h1>
          <p className="text-xs text-muted-foreground mt-1 italic">
            Social media sentiment (standalone — A/B test vs composite)
          </p>
        </div>
        <Button onClick={loadData} size="sm" variant="outline">
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
        </Button>
      </div>

      {/* All-sources-unreachable banner — shown only when every source failed
          and we have zero aggregated posts. Surfaces the underlying network /
          IP-block issue to the user instead of a misleading 0.00 score. */}
      {allSourcesFailed && (
        <div
          role="alert"
          className="border border-amber-500/50 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-200"
        >
          <p className="font-medium mb-1">
            Unable to fetch social sentiment data — all sources returned errors.
          </p>
          <p className="text-xs">
            This is typically a network / IP-block issue from the server
            (Reddit, StockTwits, Forex Factory, and TradingView all block
            non-browser User-Agents or sandbox server IPs). Run the macro
            pipeline locally where these sources aren&apos;t blocked, or try
            again later. See source errors below.
          </p>
        </div>
      )}

      {/* Overall gauge */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium">Overall sentiment</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {overall ? (
            <>
              <div className="flex items-baseline gap-3">
                <span className={cn("font-serif text-3xl", overallColor)}>
                  {score > 0 ? "+" : ""}
                  {score.toFixed(2)}
                </span>
                <span className={cn("text-sm uppercase tracking-wider", overallColor)}>
                  {overallTone}
                </span>
                <span className="ml-auto text-xs text-muted-foreground">
                  Generated {new Date(data.generatedAt).toLocaleString()}
                </span>
              </div>
              {/* Sentiment bar: bullish % / neutral % / bearish % */}
              <div className="flex h-3 w-full overflow-hidden rounded-full border border-border">
                <div
                  className="bg-emerald-500/70"
                  style={{ width: `${overall.bullishPct * 100}%` }}
                  title={`Bullish ${fmtPct(overall.bullishPct)}`}
                />
                <div
                  className="bg-muted-foreground/30"
                  style={{ width: `${overall.neutralPct * 100}%` }}
                  title={`Neutral ${fmtPct(overall.neutralPct)}`}
                />
                <div
                  className="bg-red-500/70"
                  style={{ width: `${overall.bearishPct * 100}%` }}
                  title={`Bearish ${fmtPct(overall.bearishPct)}`}
                />
              </div>
              <div className="flex items-center gap-4 text-xs">
                <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                  <TrendingUp className="h-3 w-3" /> Bullish {fmtPct(overall.bullishPct)}
                </span>
                <span className="inline-flex items-center gap-1 text-muted-foreground">
                  <Minus className="h-3 w-3" /> Neutral {fmtPct(overall.neutralPct)}
                </span>
                <span className="inline-flex items-center gap-1 text-red-600 dark:text-red-400">
                  <TrendingDown className="h-3 w-3" /> Bearish {fmtPct(overall.bearishPct)}
                </span>
              </div>
              {/* Score meter (-1..+1) */}
              <div className="relative h-2 w-full rounded-full bg-muted-foreground/15">
                <div
                  className="absolute top-0 h-2 w-1 bg-foreground rounded"
                  style={{ left: `calc(${scorePct}% - 2px)` }}
                />
              </div>
              <div className="flex justify-between text-[10px] text-muted-foreground">
                <span>-1 (extreme bearish)</span>
                <span>0 (neutral)</span>
                <span>+1 (extreme bullish)</span>
              </div>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">No overall score available.</p>
          )}
        </CardContent>
      </Card>

      {/* Sources strip */}
      {data.sources.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {data.sources.map((s) => (
            <span
              key={s.platform}
              className="inline-flex items-center gap-1.5 border border-border bg-card px-2.5 py-1 text-[11px]"
            >
              {PLATFORM_ICONS[s.platform] ?? <Activity className="h-3 w-3" />}
              <span className="font-medium uppercase tracking-wider text-foreground">
                {s.platform}
              </span>
              <span className="text-muted-foreground">· {s.posts} posts</span>
            </span>
          ))}
        </div>
      )}

      {/* Per-currency breakdown */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium">Per-currency breakdown</CardTitle>
        </CardHeader>
        <CardContent>
          {data.perCurrency.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No currency mentions detected in the fetched posts.
            </p>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {data.perCurrency.map((c) => {
                const tone =
                  c.sentiment === "bullish"
                    ? "border-emerald-500/40 text-emerald-600 dark:text-emerald-400"
                    : c.sentiment === "bearish"
                      ? "border-red-500/40 text-red-600 dark:text-red-400"
                      : "border-border text-muted-foreground";
                return (
                  <div
                    key={c.currency}
                    className={cn("border bg-card p-2.5 flex flex-col gap-1", tone)}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-sm text-foreground">{c.currency}</span>
                      <SentimentIcon s={c.sentiment} />
                    </div>
                    <div className="flex items-baseline justify-between text-[11px]">
                      <span className={tone}>
                        {c.score > 0 ? "+" : ""}
                        {c.score.toFixed(2)}
                      </span>
                      <span className="text-muted-foreground">{c.mentions} mentions</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Top bullish + bearish */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              Top bullish posts
            </CardTitle>
          </CardHeader>
          <CardContent>
            {data.topBullish.length === 0 ? (
              <p className="text-xs text-muted-foreground">No bullish posts found.</p>
            ) : (
              <div className="space-y-2 max-h-96 overflow-y-auto">
                {data.topBullish.map((p, i) => (
                  <PostCard key={`b-${i}`} post={p} />
                ))}
              </div>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <TrendingDown className="h-4 w-4 text-red-600 dark:text-red-400" />
              Top bearish posts
            </CardTitle>
          </CardHeader>
          <CardContent>
            {data.topBearish.length === 0 ? (
              <p className="text-xs text-muted-foreground">No bearish posts found.</p>
            ) : (
              <div className="space-y-2 max-h-96 overflow-y-auto">
                {data.topBearish.map((p, i) => (
                  <PostCard key={`s-${i}`} post={p} />
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Errors — grouped by platform with per-platform post count badges.
          Each platform header shows the platform name + a small badge with
          the post count (0 when fully failed, N when partially worked) so the
          user can see at a glance which sources are returning data and which
          are not. The actual error messages include the final URL tried +
          HTTP status code so the user can debug what actually failed. */}
      {data.errors.length > 0 && (
        <div className="border border-amber-500/40 bg-amber-500/5 p-3 text-xs">
          <p className="font-medium text-foreground mb-2">
            {allSourcesFailed
              ? "Source errors (all sources failed):"
              : "Source errors (non-fatal):"}
          </p>
          <div className="space-y-2.5">
            {platformKeys.map((p) => {
              const posts = postsByPlatform[p] ?? 0;
              const ok = posts > 0;
              return (
                <div key={p}>
                  <div className="flex items-center gap-2 mb-1">
                    <span className="font-medium uppercase tracking-wider text-foreground">
                      {p}
                    </span>
                    <span
                      className={cn(
                        "inline-flex items-center px-1.5 py-0.5 text-[10px] border",
                        ok
                          ? "border-emerald-500/40 text-emerald-600 dark:text-emerald-400"
                          : "border-red-500/40 text-red-600 dark:text-red-400",
                      )}
                    >
                      {posts} posts
                    </span>
                  </div>
                  <ul className="list-disc list-inside space-y-0.5 text-muted-foreground ml-2">
                    {errorsByPlatform[p].map((e, i) => (
                      <li key={i}>{e}</li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export default SocialSentimentPanel;
