import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

// Free CoinGecko proxy for the On-Chain panel. No API key is needed for
// these public endpoints (subject to CoinGecko's free rate limit).
const BASE = "https://api.coingecko.com/api/v3";

const ALLOWED_COINS = new Set([
  "bitcoin",
  "ethereum",
  "solana",
  "avalanche-2",
  "matic-network",
]);

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const type = sp.get("type") ?? "markets";
  const coinId = sp.get("coin_id") ?? "bitcoin";
  const days = Math.min(365, Math.max(1, parseInt(sp.get("days") || "30", 10) || 30));

  if (!ALLOWED_COINS.has(coinId)) {
    return NextResponse.json({ error: "unknown coin" }, { status: 400 });
  }

  let url: string;
  if (type === "markets") {
    url = `${BASE}/coins/markets?vs_currency=usd&ids=${coinId}`;
  } else if (type === "chart") {
    url = `${BASE}/coins/${coinId}/market_chart?vs_currency=usd&days=${days}&interval=daily`;
  } else if (type === "exchanges") {
    url = `${BASE}/exchanges?per_page=10&page=1`;
  } else {
    return NextResponse.json({ error: "unknown type" }, { status: 400 });
  }

  try {
    const r = await fetch(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(12000),
      cache: "no-store",
    });
    if (!r.ok) {
      return NextResponse.json(
        { error: `CoinGecko returned HTTP ${r.status}` },
        { status: 502 },
      );
    }
    const data = await r.json();
    return NextResponse.json(data);
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "CoinGecko request failed" },
      { status: 502 },
    );
  }
}
