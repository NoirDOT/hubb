import { NextResponse } from "next/server";
import { getMacroSnapshot } from "@/lib/quant-macro/persist";
import { CCY_PROXY } from "@/lib/quant-macro/intermarket";
import { fetchYahooMulti } from "@/lib/quant-macro/yahoo-fetch";
import { fetchCalendar } from "@/lib/quant-macro/calendar";
import bundledSnapshot from "@/data/macro_last_live.json";

export const dynamic = "force-dynamic";
export const maxDuration = 90;

function parseNum(s: unknown): number | null {
  if (s == null || s === "") return null;
  const n = Number(String(s).replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(n) ? n : null;
}

function dateKeyOf(unixSec: number): string {
  return new Date(unixSec * 1000).toISOString().slice(0, 10);
}

/**
 * GET /api/quant-macro/release-reactions
 * Replay-lite: for recent high-impact releases in the snapshot calendar,
 * what did the relevant currency proxy, DXY, gold and SPX actually do on
 * the release day (close vs prior close, daily bars)? Computed on the fly
 * from free Yahoo data — no stored history beyond the snapshot week.
 */
export async function GET() {
  try {
    const dbSnapshot = (await getMacroSnapshot().catch(() => null)) as Record<string, any> | null;
    const bundled = bundledSnapshot as { timestamp?: string } | null;
    const bundledSnapshotObj: Record<string, any> | null =
      bundled && typeof bundled.timestamp === "string" ? { ...bundled, _source: "snapshot" } : null;
    let snapshot = dbSnapshot ?? bundledSnapshotObj;
    let events: any[] = Array.isArray(snapshot?.calendar) ? snapshot.calendar : [];
    // If the live snapshot week has no printed actuals yet, fall back to the
    // bundled snapshot's week so the panel still shows real reactions.
    const hasActuals = (evs: any[]) =>
      evs.some((e) => e?.importance === "high" && parseNum(e.actual) != null && parseNum(e.forecast) != null);
    if (!hasActuals(events) && bundledSnapshotObj && bundledSnapshotObj !== snapshot) {
      const bundledEvents: any[] = Array.isArray(bundledSnapshotObj.calendar) ? bundledSnapshotObj.calendar : [];
      if (hasActuals(bundledEvents)) {
        snapshot = bundledSnapshotObj;
        events = bundledEvents;
      }
    }
    // Merge the LIVE ForexFactory feed: actuals print intraday, but the
    // snapshot only refreshes daily — without this merge the panel stays
    // empty until the next morning's refresh (and bundled snapshots
    // captured pre-release carry no actuals at all).
    try {
      const live = await fetchCalendar();
      if (live.length > 0) {
        const keyOf = (e: any) => `${String(e?.date ?? "").slice(0, 10)}|${String(e?.currency ?? "").toUpperCase()}|${String(e?.event ?? "")}`;
        const liveByKey = new Map(live.map((e) => [keyOf(e), e]));
        events = events.map((e) => {
          const l: any = liveByKey.get(keyOf(e));
          if (l && parseNum(l.actual) != null) {
            return {
              ...e,
              actual: l.actual,
              forecast: parseNum(e.forecast) != null ? e.forecast : l.forecast,
              previous: e.previous || l.previous,
            };
          }
          return e;
        });
        const known = new Set(events.map(keyOf));
        for (const l of live) {
          if (!known.has(keyOf(l))) events.push(l);
        }
      }
    } catch {
      // Live merge is best-effort; snapshot events still apply below.
    }
    const now = new Date();
    const windowStart = new Date(now.getTime() - 14 * 86400000);
    const recent = events
      .filter((e) => {
        if (e?.importance !== "high") return false;
        const d = String(e.date ?? "").slice(0, 10);
        if (!d || d > now.toISOString().slice(0, 10)) return false;
        if (d < windowStart.toISOString().slice(0, 10)) return false;
        return parseNum(e.actual) != null && parseNum(e.forecast) != null;
      })
      .sort((a, b) => (String(b.date) < String(a.date) ? -1 : 1))
      .slice(0, 12);

    if (recent.length === 0) {
      return NextResponse.json({ reactions: [], note: "No high-impact releases with actuals in the current snapshot window." });
    }

    const tickers = new Set<string>(["DX-Y.NYB", "GC=F", "^GSPC"]);
    for (const e of recent) {
      const proxy = CCY_PROXY[String(e.currency ?? "").toUpperCase()];
      if (proxy) tickers.add(proxy.ticker);
    }
    const earliest = new Date(String(recent[recent.length - 1].date).slice(0, 10) + "T00:00:00Z");
    const period1 = new Date(earliest.getTime() - 4 * 86400000);
    let prices: Record<string, Array<{ timestamp: number; close: number }>> = {};
    try {
      prices = await fetchYahooMulti([...tickers], { period1, period2: now, interval: "1d" });
    } catch {
      prices = {};
    }

    const reactionFor = (ticker: string, eventDate: string): number | null => {
      const candles = (prices[ticker] ?? []).filter((c) => Number.isFinite(c.close));
      let idx = -1;
      for (let i = 0; i < candles.length; i++) {
        if (dateKeyOf(candles[i]!.timestamp) <= eventDate) idx = i;
        else break;
      }
      if (idx < 1) return null;
      const prev = candles[idx - 1]!.close;
      const cur = candles[idx]!.close;
      if (!(prev > 0)) return null;
      return Math.round((cur / prev - 1) * 10000) / 100;
    };

    const reactions = recent.map((e) => {
      const ccy = String(e.currency ?? "").toUpperCase();
      const actual = parseNum(e.actual) as number;
      const forecast = parseNum(e.forecast) as number;
      const diff = Math.round((actual - forecast) * 1000) / 1000;
      const proxy = CCY_PROXY[ccy];
      const series: Array<{ label: string; ticker: string; chgPct: number | null }> = [];
      if (proxy) series.push({ label: ccy, ticker: proxy.ticker, chgPct: reactionFor(proxy.ticker, String(e.date).slice(0, 10)) });
      series.push({ label: "USD", ticker: "DX-Y.NYB", chgPct: reactionFor("DX-Y.NYB", String(e.date).slice(0, 10)) });
      series.push({ label: "Gold", ticker: "GC=F", chgPct: reactionFor("GC=F", String(e.date).slice(0, 10)) });
      series.push({ label: "SPX", ticker: "^GSPC", chgPct: reactionFor("^GSPC", String(e.date).slice(0, 10)) });
      return {
        date: String(e.date).slice(0, 10),
        time: e.time ?? "",
        currency: ccy,
        event: e.event ?? "",
        forecast: String(e.forecast ?? ""),
        previous: String(e.previous ?? ""),
        actual: String(e.actual ?? ""),
        surpriseDiff: diff,
        surprise: diff > 0 ? "hotter" : diff < 0 ? "cooler" : "on forecast",
        reactions: series,
      };
    });

    return NextResponse.json({ reactions, snapshotAt: snapshot?.timestamp ?? null });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e), reactions: [] },
      { status: 500 },
    );
  }
}
