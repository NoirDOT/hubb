import { NextResponse } from "next/server";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";
// 5 minutes — this is a read-only aggregate over historical tables; cached at the
// edge layer if you add a CDN. 300s staleTime on the client is fine.
export const revalidate = 0;
export const maxDuration = 60;

// ─── Types ─────────────────────────────────────────────────────────────────

interface DayBucket {
  date: string; // YYYY-MM-DD
  trades: number;
  articles: number;
  signals: number;
  macroRuns: number;
  ideas: number;
}

interface PlatformActivityResponse {
  window: "30d";
  generatedAt: string;
  series: DayBucket[];
  totals: {
    trades: number;
    articles: number;
    signals: number;
    macroRuns: number;
    ideas: number;
  };
}

interface RawCountRow {
  d: string;
  c: number;
}

// ─── Helpers ───────────────────────────────────────────────────────────────

/** Returns the last `n` days as YYYY-MM-DD strings, oldest first, including today. */
function lastNDates(n: number): string[] {
  const out: string[] = [];
  const today = new Date();
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setUTCDate(today.getUTCDate() - i);
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

async function countByDay(
  table: string,
  dateColumn: string,
  sinceMs: number
): Promise<Record<string, number>> {
  // Identifier allow-list — protects the raw SQL below from injection. Only
  // these exact table.column names are ever interpolated; the date param is
  // bound as a prepared-statement parameter.
  const ALLOWED: Record<string, Set<string>> = {
    Trade: new Set(["openTime"]),
    qm_articles: new Set(["fetchedAt"]),
    qf_ict_signals: new Set(["timestamp"]),
    qm_macro_runs: new Set(["startedAt"]),
    qm_ideas: new Set(["createdAt"]),
  };
  if (!ALLOWED[table] || !ALLOWED[table].has(dateColumn)) {
    throw new Error(`Disallowed table.column: ${table}.${dateColumn}`);
  }
  // SQLite stores Prisma DateTime as INTEGER epoch-millis. To group by day we
  // first convert millis → seconds and let SQLite's `datetime(..., 'unixepoch')`
  // interpret it, then strftime extracts YYYY-MM-DD (UTC).
  const sql = `SELECT strftime('%Y-%m-%d', datetime("${table}"."${dateColumn}" / 1000, 'unixepoch')) AS d,
                      COUNT(*) AS c
               FROM "${table}"
               WHERE "${table}"."${dateColumn}" >= ?
               GROUP BY d`;
  const out = (await db.$queryRawUnsafe<RawCountRow[]>(sql, sinceMs)) as RawCountRow[];
  const map: Record<string, number> = {};
  for (const r of out) {
    if (r.d) map[r.d] = Number(r.c) || 0;
  }
  return map;
}

// ─── GET handler ───────────────────────────────────────────────────────────

export async function GET() {
  const generatedAt = new Date().toISOString();
  const dates = lastNDates(30);
  // Epoch-millis for the start of the oldest day in the window. All Prisma
  // DateTime columns are stored as INTEGER ms, so a numeric comparison is
  // both correct and index-friendly.
  const sinceMs = new Date(dates[0] + "T00:00:00.000Z").getTime();

  try {
    // Fire all 5 group-by queries in parallel — they're independent.
    const [tradesMap, articlesMap, signalsMap, macroRunsMap, ideasMap] =
      await Promise.all([
        countByDay("Trade", "openTime", sinceMs),
        countByDay("qm_articles", "fetchedAt", sinceMs),
        countByDay("qf_ict_signals", "timestamp", sinceMs),
        countByDay("qm_macro_runs", "startedAt", sinceMs),
        countByDay("qm_ideas", "createdAt", sinceMs),
      ]);

    const series: DayBucket[] = dates.map((date) => ({
      date,
      trades: tradesMap[date] ?? 0,
      articles: articlesMap[date] ?? 0,
      signals: signalsMap[date] ?? 0,
      macroRuns: macroRunsMap[date] ?? 0,
      ideas: ideasMap[date] ?? 0,
    }));

    const totals = {
      trades: series.reduce((a, b) => a + b.trades, 0),
      articles: series.reduce((a, b) => a + b.articles, 0),
      signals: series.reduce((a, b) => a + b.signals, 0),
      macroRuns: series.reduce((a, b) => a + b.macroRuns, 0),
      ideas: series.reduce((a, b) => a + b.ideas, 0),
    };

    const body: PlatformActivityResponse = {
      window: "30d",
      generatedAt,
      series,
      totals,
    };

    return NextResponse.json(body, {
      headers: {
        "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600",
      },
    });
  } catch (e: unknown) {
    console.error("[/api/platform/activity] error:", (e instanceof Error ? e.message : String(e)));
    return NextResponse.json(
      {
        ok: false,
        error: (e instanceof Error ? e.message : "Failed to aggregate platform activity"),
      },
      { status: 500 }
    );
  }
}
