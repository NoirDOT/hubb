/**
 * Onchain Metrics API — fetches REAL market data from free public APIs.
 *
 * Data sources:
 *   - CoinGecko (free, no key): price, volume, market cap
 *   - Binance public API (free, no key): funding rates, open interest
 *
 * Metrics that require paid APIs (Glassnode, Nansen, etc.) are clearly
 * marked as "requires API key" instead of being faked with simulated data.
 */
import { NextRequest, NextResponse } from 'next/server';

// ── Symbol mapping ─────────────────────────────────────────────
const COINGECKO_IDS: Record<string, string> = {
  BTC: 'bitcoin',
  ETH: 'ethereum',
  SOL: 'solana',
  AVAX: 'avalanche-2',
  MATIC: 'matic-network',
  DOT: 'polkadot',
  LINK: 'chainlink',
  ADA: 'cardano',
  XRP: 'ripple',
  DOGE: 'dogecoin',
};

const BINANCE_SYMBOLS: Record<string, string> = {
  BTC: 'BTCUSDT',
  ETH: 'ETHUSDT',
  SOL: 'SOLUSDT',
  AVAX: 'AVAXUSDT',
  MATIC: 'MATICUSDT',
  DOT: 'DOTUSDT',
  LINK: 'LINKUSDT',
  ADA: 'ADAUSDT',
  XRP: 'XRPUSDT',
  DOGE: 'DOGEUSDT',
};

interface DailyPoint {
  date: string;
  price: number;
  volume: number;
  market_cap: number;
  price_change_pct: number;
  funding_rate: number | null;
  open_interest_b: number | null;
}

interface OnchainResult {
  symbol: string;
  days: number;
  data_source: string;
  note: string;
  daily_data: DailyPoint[];
  current_summary: Record<string, string | number>;
  signals: {
    price_momentum: number;
    volume_trend: number;
    funding: number;
    composite: number;
    composite_label: string;
  };
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const symbol = (body.symbol || 'BTC').toUpperCase();
    const days = Math.min(Math.max(body.days || 30, 7), 365);

    const geckoId = COINGECKO_IDS[symbol];
    const binanceSymbol = BINANCE_SYMBOLS[symbol];

    if (!geckoId) {
      return NextResponse.json(
        { detail: `Unsupported symbol: ${symbol}. Supported: ${Object.keys(COINGECKO_IDS).join(', ')}` },
        { status: 400 }
      );
    }

    // ── Fetch real price/volume/market cap from CoinGecko ───────
    const geckoUrl = `https://api.coingecko.com/api/v3/coins/${geckoId}/market_chart?vs_currency=usd&days=${days}&interval=daily`;
    const geckoRes = await fetch(geckoUrl, {
      headers: { 'Accept': 'application/json' },
      signal: AbortSignal.timeout(15000),
    });

    if (!geckoRes.ok) {
      const errBody = await geckoRes.text();
      console.error(`[Onchain] CoinGecko error ${geckoRes.status}:`, errBody.slice(0, 200));
      return NextResponse.json(
        {
          detail: `Failed to fetch market data from CoinGecko (HTTP ${geckoRes.status}). The free API may be rate-limited — try again in a minute.`,
        },
        { status: 502 }
      );
    }

    const geckoData = await geckoRes.json();
    const prices: [number, number][] = geckoData.prices || [];
    const volumes: [number, number][] = geckoData.total_volumes || [];
    const marketCaps: [number, number][] = geckoData.market_caps || [];

    if (prices.length === 0) {
      return NextResponse.json(
        { detail: 'CoinGecko returned no price data' },
        { status: 502 }
      );
    }

    // ── Fetch funding rates from Binance (public, no key) ──────
    let fundingRates: Record<string, number> = {};
    if (binanceSymbol) {
      try {
        const binanceUrl = `https://fapi.binance.com/fapi/v1/fundingRate?symbol=${binanceSymbol}&limit=${days}`;
        const binanceRes = await fetch(binanceUrl, {
          signal: AbortSignal.timeout(10000),
        });
        if (binanceRes.ok) {
          const binanceData = await binanceRes.json();
          for (const fr of binanceData) {
            const date = new Date(fr.fundingTime).toISOString().slice(0, 10);
            fundingRates[date] = parseFloat(fr.fundingRate);
          }
        }
      } catch (e) {
        console.warn('[Onchain] Binance funding rate fetch failed:', e);
      }
    }

    // ── Fetch open interest from Binance ───────────────────────
    let openInterest: number | null = null;
    if (binanceSymbol) {
      try {
        const oiUrl = `https://fapi.binance.com/fapi/v1/openInterest?symbol=${binanceSymbol}`;
        const oiRes = await fetch(oiUrl, { signal: AbortSignal.timeout(10000) });
        if (oiRes.ok) {
          const oiData = await oiRes.json();
          openInterest = parseFloat(oiData.openInterest);
        }
      } catch (e) {
        console.warn('[Onchain] Binance open interest fetch failed:', e);
      }
    }

    // ── Build daily data array ─────────────────────────────────
    const dailyData: DailyPoint[] = [];
    for (let i = 0; i < prices.length; i++) {
      const [ts, price] = prices[i];
      const date = new Date(ts).toISOString().slice(0, 10);
      const volume = volumes[i]?.[1] || 0;
      const marketCap = marketCaps[i]?.[1] || 0;
      const prevPrice = i > 0 ? prices[i - 1][1] : price;
      const priceChangePct = prevPrice > 0 ? ((price - prevPrice) / prevPrice) * 100 : 0;

      dailyData.push({
        date,
        price: Math.round(price * 100) / 100,
        volume: Math.round(volume),
        market_cap: Math.round(marketCap),
        price_change_pct: Math.round(priceChangePct * 100) / 100,
        funding_rate: fundingRates[date] !== undefined ? Math.round(fundingRates[date] * 10000) / 10000 : null,
        open_interest_b: i === prices.length - 1 && openInterest !== null
          ? Math.round((openInterest * price) / 1e9 * 100) / 100
          : null,
      });
    }

    // ── Compute signals from real data ─────────────────────────
    const recentPrices = dailyData.slice(-7).map(d => d.price);
    const olderPrices = dailyData.slice(-14, -7).map(d => d.price);
    const recentAvg = recentPrices.reduce((s, v) => s + v, 0) / recentPrices.length;
    const olderAvg = olderPrices.length > 0 ? olderPrices.reduce((s, v) => s + v, 0) / olderPrices.length : recentAvg;
    const priceMomentum = recentAvg > olderAvg ? 1 : recentAvg < olderAvg ? -1 : 0;

    const recentVolumes = dailyData.slice(-7).map(d => d.volume);
    const olderVolumes = dailyData.slice(-14, -7).map(d => d.volume);
    const recentVolAvg = recentVolumes.reduce((s, v) => s + v, 0) / recentVolumes.length;
    const olderVolAvg = olderVolumes.length > 0 ? olderVolumes.reduce((s, v) => s + v, 0) / olderVolumes.length : recentVolAvg;
    const volumeTrend = recentVolAvg > olderVolAvg * 1.1 ? 1 : recentVolAvg < olderVolAvg * 0.9 ? -1 : 0;

    // Funding signal (from most recent available)
    const lastFunding = dailyData.filter(d => d.funding_rate !== null).slice(-1)[0]?.funding_rate;
    let fundingSignal = 0;
    if (lastFunding !== undefined && lastFunding !== null) {
      if (lastFunding > 0.0001) fundingSignal = -1; // High funding = bearish (longs paying shorts)
      else if (lastFunding < -0.0001) fundingSignal = 1; // Negative funding = bullish
    }

    const composite = Math.round((0.4 * priceMomentum + 0.3 * volumeTrend + 0.3 * fundingSignal) * 100) / 100;
    const compositeLabel = composite > 0.3 ? 'bullish' : composite < -0.3 ? 'bearish' : 'neutral';

    // ── Current summary ────────────────────────────────────────
    const lastDay = dailyData[dailyData.length - 1];
    const firstDay = dailyData[0];
    const totalReturn = firstDay.price > 0 ? ((lastDay.price - firstDay.price) / firstDay.price) * 100 : 0;
    const maxPrice = Math.max(...dailyData.map(d => d.price));
    const minPrice = Math.min(...dailyData.map(d => d.price));
    const avgVolume = dailyData.reduce((s, d) => s + d.volume, 0) / dailyData.length;

    const result: OnchainResult = {
      symbol,
      days,
      data_source: 'live',
      note: `Real market data from CoinGecko (price, volume, market cap) and Binance (funding rates, open interest). Whale tracking and exchange flows require a paid Glassnode/Nansen API key.`,
      daily_data: dailyData,
      current_summary: {
        current_price: `$${lastDay.price.toLocaleString()}`,
        period_return: `${totalReturn > 0 ? '+' : ''}${totalReturn.toFixed(2)}%`,
        period_high: `$${maxPrice.toLocaleString()}`,
        period_low: `$${minPrice.toLocaleString()}`,
        avg_volume: `$${(avgVolume / 1e9).toFixed(2)}B`,
        open_interest: lastDay.open_interest_b !== null ? `$${lastDay.open_interest_b}B` : 'N/A',
        funding_rate: lastFunding !== undefined && lastFunding !== null ? `${(lastFunding * 100).toFixed(4)}%` : 'N/A',
      },
      signals: {
        price_momentum: priceMomentum,
        volume_trend: volumeTrend,
        funding: fundingSignal,
        composite,
        composite_label: compositeLabel,
      },
    };

    return NextResponse.json(result);
  } catch (error: any) {
    console.error('[Onchain] Error:', error);
    return NextResponse.json(
      { detail: error?.message ?? 'Internal error' },
      { status: 400 }
    );
  }
}
