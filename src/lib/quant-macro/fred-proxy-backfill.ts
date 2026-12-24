// FRED proxy backfill as a reusable function.
// Also used by scripts/backfill-fred-proxy.ts, so the series list and the
// logic exist in one place only.

import { db } from "@/lib/db";
import { fetchFredFirstReleaseSeries } from "./fred-vintage";

interface SeriesSpec {
  seriesId: string;
  event: string;
  currency: string;
  importance: "high" | "medium" | "low";
  observationStart: string;
  forecastWindow: number;
  /** Typical release time in UTC (HH:MM). Fixed standard time: DST moves
   * US, EU and UK releases by one hour for part of the year. */
  releaseTimeUtc: string;
}

const SERIES: SeriesSpec[] = [
  // USD
  {
    seriesId: "CPIAUCSL",
    event: "CPI y/y",
    currency: "USD",
    importance: "high",
    observationStart: "2011-01-01",
    forecastWindow: 6,
    releaseTimeUtc: "13:30", // 08:30 ET
  },
  {
    seriesId: "PAYEMS",
    event: "Non-Farm Employment Change",
    currency: "USD",
    importance: "high",
    observationStart: "2011-01-01",
    forecastWindow: 6,
    releaseTimeUtc: "13:30", // 08:30 ET
  },
  {
    seriesId: "PCEPILFE",
    event: "Core PCE Price Index m/m",
    currency: "USD",
    importance: "high",
    observationStart: "2011-01-01",
    forecastWindow: 6,
    releaseTimeUtc: "13:30", // 08:30 ET
  },
  {
    seriesId: "UNRATE",
    event: "Unemployment Rate",
    currency: "USD",
    importance: "high",
    observationStart: "2011-01-01",
    forecastWindow: 6,
    releaseTimeUtc: "13:30", // 08:30 ET, with the jobs report
  },
  {
    seriesId: "INDPRO",
    event: "Industrial Production m/m",
    currency: "USD",
    importance: "medium",
    observationStart: "2011-01-01",
    forecastWindow: 6,
    releaseTimeUtc: "14:15", // 09:15 ET
  },
  {
    seriesId: "ICSA",
    event: "Unemployment Claims",
    currency: "USD",
    importance: "medium",
    observationStart: "2015-01-01",
    forecastWindow: 4,
    releaseTimeUtc: "13:30", // 08:30 ET, every Thursday
  },
  // EUR
  {
    seriesId: "CP0000EZ19M086NEST",
    event: "CPI y/y",
    currency: "EUR",
    importance: "high",
    observationStart: "2011-01-01",
    forecastWindow: 6,
    releaseTimeUtc: "10:00", // 11:00 CET, Eurostat
  },
  {
    seriesId: "LRHUTTTTEZM156S",
    event: "Unemployment Rate",
    currency: "EUR",
    importance: "high",
    observationStart: "1990-01-01",
    forecastWindow: 6,
    releaseTimeUtc: "10:00", // 11:00 CET, Eurostat
  },
  // GBP
  {
    seriesId: "GBRCPIALLMINMEI",
    event: "CPI y/y",
    currency: "GBP",
    importance: "high",
    observationStart: "2011-01-01",
    forecastWindow: 6,
    releaseTimeUtc: "07:00", // 07:00 UK time, ONS
  },
  {
    seriesId: "LRHUTTTTGBM156S",
    event: "Unemployment Rate",
    currency: "GBP",
    importance: "high",
    observationStart: "1983-01-01",
    forecastWindow: 6,
    releaseTimeUtc: "07:00", // 07:00 UK time, ONS
  },
  // JPY
  {
    seriesId: "CPALCY01JPM661N",
    event: "CPI y/y",
    currency: "JPY",
    importance: "high",
    observationStart: "2011-01-01",
    forecastWindow: 6,
    releaseTimeUtc: "23:30", // 08:30 JST, Statistics Bureau of Japan
  },
  {
    seriesId: "LRHUTTTTJPM156S",
    event: "Unemployment Rate",
    currency: "JPY",
    importance: "high",
    observationStart: "1955-01-01",
    forecastWindow: 6,
    releaseTimeUtc: "23:30", // 08:30 JST, Statistics Bureau of Japan
  },
];

function eventCodeFor(currency: string, event: string): string {
  const slug = event
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  return `${currency.toUpperCase()}_${slug || "EVENT"}`;
}

function rollingMean(values: number[], n: number): number | null {
  if (values.length < n) return null;
  const window = values.slice(-n);
  return window.reduce((s, v) => s + v, 0) / window.length;
}

export async function runFredProxyBackfill(): Promise<{ created: number }> {
  let totalCreated = 0;
  for (const spec of SERIES) {
    const series = await fetchFredFirstReleaseSeries(spec.seriesId, {
      observationStart: spec.observationStart,
    });
    if (series.length === 0) continue;

    const eventCode = eventCodeFor(spec.currency, spec.event);
    const currency = spec.currency.toUpperCase();
    const sorted = [...series].sort((a, b) => (a.date < b.date ? -1 : 1));
    const pastValues: number[] = [];
    const rows: any[] = [];

    for (const point of sorted) {
      const releaseDate = point.date;
      const value = point.value;
      const releaseTsUtc = new Date(`${releaseDate}T${spec.releaseTimeUtc}:00Z`);
      if (isNaN(releaseTsUtc.getTime())) continue;

      const forecast = rollingMean(pastValues, spec.forecastWindow);
      const forecastStr = forecast != null ? String(Math.round(forecast * 1000) / 1000) : null;

      rows.push({
        currency,
        event: spec.event,
        eventCode,
        releaseTsUtc,
        importance: spec.importance,
        forecastFirst: forecastStr,
        forecastLast: forecastStr,
        previous: pastValues.length > 0 ? String(pastValues[pastValues.length - 1]) : null,
        actual: String(value),
        surpriseKind: "proxy",
        firstSeenAt: new Date(),
        lastSeenAt: new Date(),
        source: "fred-proxy",
      });

      pastValues.push(value);
    }

    // Drop generated proxy rows whose release time no longer matches the
    // spec (for example rows stored before per-series release times).
    const expected = new Set(rows.map((r) => r.releaseTsUtc.getTime()));
    try {
      const existing = await db.qmEvent.findMany({
        where: { source: "fred-proxy", eventCode },
        select: { id: true, releaseTsUtc: true },
      });
      const staleIds = existing
        .filter((r) => !expected.has(r.releaseTsUtc.getTime()))
        .map((r) => r.id);
      for (let i = 0; i < staleIds.length; i += 500) {
        await db.qmEvent.deleteMany({ where: { id: { in: staleIds.slice(i, i + 500) } } });
      }
    } catch {
      // ignore
    }

    const CHUNK = 100;
    for (let i = 0; i < rows.length; i += CHUNK) {
      const chunk = rows.slice(i, i + CHUNK);
      try {
        const res = await db.qmEvent.createMany({ data: chunk, skipDuplicates: true });
        totalCreated += res.count;
      } catch {
        // ignore
      }
    }
  }
  return { created: totalCreated };
}
