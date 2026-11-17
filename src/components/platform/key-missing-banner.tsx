"use client";

/**
 * KeyMissingBanner
 *
 * Dismissible amber banner shown at the top of the HubPage when one or more
 * of the required API keys (Gemini / FRED / Alpaca / Discord webhooks /
 * crawler webhook) are missing or malformed. Pulls from
 * GET /api/platform/key-status.
 *
 * NEXTAUTH_SECRET and REALTIME_INTERNAL_TOKEN are intentionally NOT surfaced
 * here — auth is disabled by default in the sandbox and the realtime-svc
 * degrades gracefully without its token, so neither ever blocks the
 * user-facing Hub.
 *
 * Design:
 *   - Dismissible per-key (localStorage tracks which keys the user has
 *     snoozed; the banner re-appears 24h later if the key is still missing)
 *   - Each row shows: env var name, the feature it gates, a "Get key" link
 *   - Hidden entirely if all keys are valid OR if all missing keys have been
 *     snoozed within the last 24h
 *   - `mode` prop filters which keys are shown:
 *       - "all"       (default) — show every key with likelyValid === false
 *       - "missing"   — show only keys with present === false (not set)
 *       - "invalid"   — show only keys with present === true && likelyValid === false
 *                       (set but wrong format — e.g. user pasted the entire
 *                       `KEY=placeholder` line, or used the .env.example value)
 *     The Hub page renders two instances — one "invalid" (set-but-malformed)
 *     and one "missing" (not set at all) — so the two failure modes are
 *     visually distinguished rather than mixed in one list.
 */

import { useEffect, useState } from "react";
import { AlertCircle, X, KeyRound, ExternalLink, ChevronDown } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { cn } from "@/lib/utils";

interface KeyStatus {
  name: string;
  envVar: string;
  present: boolean;
  likelyValid: boolean;
  hint: string | null;
  likelyReason: string | null;
  docsUrl: string;
}

interface KeyStatusResponse {
  keys: KeyStatus[];
  allConfigured: boolean;
  generatedAt: string;
}

type BannerMode = "all" | "missing" | "invalid";

const SNOOZE_KEY = "hubb:key-missing:snoozed-until";
const SNOOZE_TTL_MS = 24 * 60 * 60 * 1000; // 24h

/** Map each key to the feature(s) it gates - shown in the banner. */
const FEATURE_LABELS: Record<string, string> = {
  GEMINI_API_KEY: "AI briefings, Mind Pipeline idea extraction, QuantLoop research agent",
  FRED_API_KEY: "Yield curve, HY OAS spreads, regime classification",
  ALPACA_API_KEY: "Paper trading, live backtests with real data, bot deployment",
  ALPACA_API_SECRET: "Paper trading, live backtests with real data, bot deployment",
  DISCORD_WEBHOOK_URL: "Async pipeline notifications (QuantLoop, QuantMind, scraper alerts)",
  CRAWLER_WEBHOOK_URL: "Scraper/crawler status pings",
};

function loadSnoozed(): Record<string, number> {
  if (typeof window === "undefined") return {};
  try {
    return JSON.parse(localStorage.getItem(SNOOZE_KEY) ?? "{}");
  } catch {
    return {};
  }
}

function saveSnoozed(map: Record<string, number>): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(SNOOZE_KEY, JSON.stringify(map));
  } catch {
    /* ignore */
  }
}

export function KeyMissingBanner({
  mode = "all",
}: {
  mode?: BannerMode;
} = {}): React.JSX.Element | null {
  const [snoozed, setSnoozed] = useState<Record<string, number>>({});
  const [dismissed, setDismissed] = useState(false);
  const [expanded, setExpanded] = useState(false);

  // Hydrate snooze map on mount
  useEffect(() => {
    setSnoozed(loadSnoozed());
  }, []);

  const q = useQuery<KeyStatusResponse>({
    queryKey: ["platform", "key-status"],
    queryFn: async () => {
      const res = await fetch("/api/platform/key-status");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
    retry: 1,
  });

  if (dismissed) return null;
  if (!q.data) return null;
  if (q.data.allConfigured) return null;

  const now = Date.now();
  // Filter to keys that are missing/invalid AND not snoozed within 24h AND
  // match the requested `mode`.
  const visibleKeys = q.data.keys.filter((k) => {
    if (k.likelyValid) return false;
    if (mode === "missing" && k.present) return false;
    if (mode === "invalid" && !k.present) return false;
    const snoozedUntil = snoozed[k.envVar] ?? 0;
    return snoozedUntil < now;
  });

  if (visibleKeys.length === 0) return null;

  const dismissKey = (envVar: string) => {
    const next = { ...snoozed, [envVar]: now + SNOOZE_TTL_MS };
    setSnoozed(next);
    saveSnoozed(next);
  };

  return (
    <div
      className={cn(
        "rounded-xl border border-amber-500/40 bg-amber-500/8 p-3 mb-4",
        "flex flex-col gap-2"
      )}
      role="status"
      aria-live="polite"
    >
      {/* Compact header — always visible. Expand toggle shows the full list. */}
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setExpanded(!expanded)}
          className="flex items-start gap-2.5 text-left flex-1 min-w-0"
        >
          <AlertCircle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div className="min-w-0">
            <h3 className="text-xs font-semibold text-amber-900 dark:text-amber-200">
              {mode === "missing"
                ? visibleKeys.length === 1
                  ? "1 API key is not set"
                  : `${visibleKeys.length} API keys are not set`
                : mode === "invalid"
                  ? visibleKeys.length === 1
                    ? "1 API key is set but malformed"
                    : `${visibleKeys.length} API keys are set but malformed`
                  : visibleKeys.length === 1
                    ? "1 API key needs configuration"
                    : `${visibleKeys.length} API keys need configuration`}
            </h3>
            {!expanded && (
              <p className="text-[10px] text-amber-700/70 dark:text-amber-300/70 mt-0.5 truncate">
                {visibleKeys.map(k => k.envVar).join(" · ")} — click to expand
              </p>
            )}
          </div>
          <ChevronDown className={cn("h-3.5 w-3.5 text-amber-600/60 shrink-0 mt-1 transition-transform", expanded && "rotate-180")} />
        </button>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          className="text-amber-700/70 hover:text-amber-900 dark:text-amber-300/70 dark:hover:text-amber-100 transition-colors shrink-0"
          aria-label="Dismiss banner"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Expanded list — only visible when expanded */}
      {expanded && (
      <div className="flex flex-col gap-1.5 pt-2 border-t border-amber-500/20">
        {visibleKeys.map((k) => (
          <div
            key={k.envVar}
            className="flex items-start justify-between gap-3 pl-7 pr-2 py-1.5 border-t border-amber-500/20 first:border-t-0"
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <KeyRound className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <code className="font-serif text-xs text-amber-900 dark:text-amber-200 font-semibold">
                    {k.envVar}
                  </code>
                  <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-amber-500/40 text-amber-700 dark:text-amber-300 rounded-sm">
                    {k.present ? "Invalid format" : "Missing"}
                  </span>
                </div>
                <p className="text-[11px] text-amber-700/80 dark:text-amber-300/80 mt-0.5 leading-snug">
                  {FEATURE_LABELS[k.envVar] ?? "Required for one or more Hub features."}
                </p>
                {k.hint && (
                  <p className="text-[10px] text-amber-700/60 dark:text-amber-300/60 mt-0.5 font-serif">
                    {k.hint}
                  </p>
                )}
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <a
                href={k.docsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[11px] px-2 py-1 border border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 transition-colors rounded-sm"
              >
                Get key
                <ExternalLink className="h-3 w-3" />
              </a>
              <button
                type="button"
                onClick={() => dismissKey(k.envVar)}
                className="text-[11px] px-1.5 py-1 text-amber-700/60 hover:text-amber-900 dark:text-amber-300/60 dark:hover:text-amber-100 transition-colors"
                aria-label={`Snooze ${k.envVar} for 24 hours`}
                title="Snooze for 24 hours"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          </div>
        ))}
      </div>
      )}
    </div>
  );
}
