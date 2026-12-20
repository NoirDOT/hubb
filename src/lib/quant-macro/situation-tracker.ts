// ─── Phase 3: geopolitics situation tracker (GDELT + keywords + price) ──────
//
// 5 configured situations (the plan's 4 plus political risk). Each gets:
//   - GDELT article volume and tone over the last 24h (free, ~15 min updates)
//   - keyword hits from our logged headlines
//   - market confirmation from oil, gold, VIX, DXY, N225, EURUSD
// State: calm / elevated / escalating. Noisy by design: an escalation needs
// BOTH a high score AND either market confirmation or 3+ keyword hits.
// An unknown state is reported when both GDELT and headlines fail (no guessing).

import { db } from "@/lib/db";
import { getPriceBars } from "./price-bars";
import { getRecentHeadlines } from "./headline-store";
import { sendAlert, alertAlreadySent } from "./alert-delivery";
import type { DatedValue } from "./regime-v2";
import { upcomingPoliticalEvents } from "./political-events";

export interface SituationConfig {
  id: string;
  label: string;
  gdeltQuery: string;
  keywords: string[];
  assets: string[]; // price symbols used for market confirmation
}

export const SITUATIONS: SituationConfig[] = [
  {
    id: "middle_east_oil",
    label: "Middle East and oil",
    gdeltQuery: "(middle east OR israel OR iran OR \"strait of hormuz\" OR houthi) (oil OR shipping OR military OR attack)",
    keywords: ["middle east", "israel", "iran", "hormuz", "houthi", "red sea", "opec"],
    assets: ["CL=F", "GC=F", "^VIX", "EURUSD=X"],
  },
  {
    id: "us_tariffs",
    label: "US trade and tariffs",
    gdeltQuery: "(tariff OR \"trade war\" OR \"trade deal\") (united states OR china OR europe)",
    keywords: ["tariff", "trade war", "trade deal", "export controls", "sanctions"],
    assets: ["DX-Y.NYB", "ES=F", "^VIX", "EURUSD=X"],
  },
  {
    id: "russia_ukraine_energy",
    label: "Russia-Ukraine and energy",
    gdeltQuery: "(russia OR ukraine) (energy OR gas OR oil OR sanctions OR ceasefire)",
    keywords: ["russia", "ukraine", "sanctions", "gas", "pipeline", "ceasefire"],
    assets: ["GC=F", "CL=F", "^VIX", "EURUSD=X"],
  },
  {
    id: "china_taiwan",
    label: "China-Taiwan",
    gdeltQuery: "(taiwan OR \"south china sea\") (china OR military OR blockade OR exercise)",
    keywords: ["taiwan", "south china sea", "blockade", "pla", "exercise"],
    assets: ["^N225", "DX-Y.NYB", "GC=F", "^VIX"],
  },
  {
    id: "political_risk",
    label: "Elections and political risk",
    gdeltQuery: "(election OR budget OR shutdown OR \"no confidence\") (government OR parliament OR vote)",
    keywords: ["election", "budget", "shutdown", "vote", "parliament", "deadline"],
    assets: ["DX-Y.NYB", "^VIX", "GC=F", "EURUSD=X"],
  },
];

export type SituationState = "calm" | "elevated" | "escalating" | "unknown";

export interface SituationResult {
  id: string;
  label: string;
  state: SituationState;
  score: number; // 0-1
  volume: number | null; // GDELT articles in last 24h
  avgTone: number | null;
  keywordHits: number;
  marketConfirm: boolean;
  notes: string[];
  datedEvents: Array<{ date: string; region: string; event: string; note?: string }>;
}

/** Pure classifier. Kept separate so it can be tested without the network. */
export function classifySituation(input: {
  volume: number | null;
  avgTone: number | null;
  keywordHits: number;
  marketConfirm: boolean;
}): { state: SituationState; score: number } {
  if (input.volume == null && input.keywordHits === 0) {
    return { state: "unknown", score: 0 };
  }
  const volume = input.volume ?? 0;
  const volScore = Math.min(1, volume / 50) * 0.5;
  const toneScore = input.avgTone != null ? Math.max(0, Math.min(1, (-input.avgTone - 1) / 6)) * 0.3 : 0;
  const kwScore = Math.min(1, input.keywordHits / 6) * 0.2;
  const score = Math.round((volScore + toneScore + kwScore) * 100) / 100;

  if (score >= 0.65 && (input.marketConfirm || input.keywordHits >= 3)) {
    return { state: "escalating", score };
  }
  if (score >= 0.4) return { state: "elevated", score };
  return { state: "calm", score };
}

async function fetchGdelt(query: string): Promise<{ volume: number; avgTone: number | null; titles: string[] } | null> {
  const url =
    `https://api.gdeltproject.org/api/v2/doc/doc?query=${encodeURIComponent(query)}` +
    `&mode=artlist&maxrecords=75&sort=hybridrel&format=json&timespan=24h`;
  try {
    const res = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0 (compatible; MacroBiasBot/1.0)" },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) {
      console.warn(`  [SITUATION] GDELT HTTP ${res.status}`);
      return null;
    }
    const json: any = await res.json();
    const articles: any[] = Array.isArray(json?.articles) ? json.articles : [];
    const tones: number[] = [];
    const titles: string[] = [];
    for (const a of articles) {
      const t = Number(a?.tone);
      if (Number.isFinite(t)) tones.push(t);
      if (typeof a?.title === "string") titles.push(a.title);
    }
    const avgTone = tones.length ? tones.reduce((s, x) => s + x, 0) / tones.length : null;
    return { volume: articles.length, avgTone, titles };
  } catch (e: unknown) {
    console.warn(
      `  [SITUATION] GDELT fetch failed: ${e instanceof Error ? e.message : String(e)}`
    );
    return null;
  }
}

async function marketConfirmation(assets: string[]): Promise<{ confirm: boolean; moves: Record<string, number> }> {
  const moves: Record<string, number> = {};
  const since = new Date(Date.now() - 12 * 86400000);
  for (const symbol of assets) {
    const bars = await getPriceBars(symbol, "1d", since, undefined, 20);
    if (bars.length >= 4) {
      const last = bars[bars.length - 1].close;
      const back = bars[bars.length - 4].close;
      if (back > 0) moves[symbol] = Math.round((last / back - 1) * 10000) / 100;
    }
  }
  const values = Object.values(moves);
  const confirm = values.some((m) => Math.abs(m) >= 2) || (moves["^VIX"] ?? 0) >= 10;
  return { confirm, moves };
}

/** Run the tracker for every situation, store snapshots and alert on escalation. */
export async function runSituationTracker(): Promise<{
  results: SituationResult[];
  alerted: number;
}> {
  const headlines = await getRecentHeadlines(150);
  const recentTitles = headlines
    .filter((h) => Date.now() - h.firstSeenAt.getTime() <= 24 * 3600 * 1000)
    .map((h) => h.title.toLowerCase());
  const datedEvents = upcomingPoliticalEvents(new Date(), 30);
  const results: SituationResult[] = [];
  let alerted = 0;

  for (const cfg of SITUATIONS) {
    const notes: string[] = [];
    let volume: number | null = null;
    let avgTone: number | null = null;

    const gdelt = await fetchGdelt(cfg.gdeltQuery);
    if (gdelt) {
      volume = gdelt.volume;
      avgTone = gdelt.avgTone;
      notes.push(
        `GDELT: ${gdelt.volume} articles in 24h` +
          (gdelt.avgTone != null ? `, average tone ${gdelt.avgTone.toFixed(1)}` : ", no tone field")
      );
    } else {
      notes.push("GDELT unavailable — volume and tone unknown this run");
    }

    const keywordHits = recentTitles.filter((t) => cfg.keywords.some((k) => t.includes(k))).length;
    const market = await marketConfirmation(cfg.assets);
    if (Object.keys(market.moves).length === 0) {
      notes.push("No stored price bars — market confirmation not checked (run the bars job)");
    }

    const cls = classifySituation({
      volume,
      avgTone,
      keywordHits,
      marketConfirm: market.confirm,
    });

    const result: SituationResult = {
      id: cfg.id,
      label: cfg.label,
      state: cls.state,
      score: cls.score,
      volume,
      avgTone,
      keywordHits,
      marketConfirm: market.confirm,
      notes,
      datedEvents: datedEvents.filter(
        (e) =>
          cfg.keywords.some((k) => e.event.toLowerCase().includes(k)) ||
          e.region.toLowerCase().includes(cfg.id.split("_")[0])
      ),
    };
    results.push(result);

    try {
      await db.qmSituationSnapshot.create({
        data: {
          situation: cfg.id,
          state: result.state,
          score: result.score,
          detailJson: JSON.stringify({ ...result, moves: market.moves }),
        },
      });
    } catch (e: unknown) {
      console.warn(
        `  [SITUATION] snapshot save failed: ${e instanceof Error ? e.message : String(e)}`
      );
    }

    if (result.state === "escalating") {
      const kind = `situation:${cfg.id}`;
      if (!(await alertAlreadySent(kind, 6 * 3600 * 1000))) {
        const res = await sendAlert({
          kind,
          title: `Situation escalating: ${cfg.label}`,
          message:
            `ESCALATING — ${cfg.label}\n` +
            `Score ${Math.round(result.score * 100)}/100, ` +
            `GDELT ${result.volume ?? "?"} articles, tone ${result.avgTone?.toFixed(1) ?? "?"}, ` +
            `keyword hits ${result.keywordHits}, market confirmed: ${result.marketConfirm ? "yes" : "no"}.\n` +
            `Alerts only: this does not place trades.`,
          ref: result,
        });
        if (res.sent) alerted++;
      }
    }
  }

  return { results, alerted };
}
