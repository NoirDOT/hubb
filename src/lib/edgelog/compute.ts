// EdgeLog trade computation helpers — instrument-aware.
//
// Auto-calculates pips, risk amount, R-multiple, and % return from the
// raw trade fields (entry, exit, SL, lots, symbol) so the user doesn't
// have to. Instrument-aware: forex = 0.0001 pip, JPY pairs = 0.01,
// gold (XAUUSD) = 0.1 pt, indices = 1 pt, crypto = $1.
//
// Why not yahoo-finance2: we fetch current prices via the existing
// /api/edgelog/market-data route (Yahoo v8 chart API) only when needed
// for live-price fills. Pip/R computation is pure math — no network.

export interface InstrumentMeta {
  kind: "forex" | "jpy" | "metal" | "index" | "crypto" | "stock";
  pipSize: number; // smallest increment that = 1 pip/point
  decimals: number;
  label: "pips" | "pts" | "$";
  // contract size × pip value per pip per 1.0 lot, in account currency (USD)
  pipValuePerLot: number;
}

// Detect instrument type from a trading symbol. Handles both broker
// notation (EURUSD, XAUUSD, US30, BTCUSD) and Yahoo notation (EURUSD=X,
// GC=F, ^DJI, BTC-USD).
export function detectInstrument(symbol: string): InstrumentMeta {
  const s = symbol.toUpperCase().replace("/", "").replace("-", "").replace("=X", "").replace("=F", "");
  // JPY quote currency (USDJPY, EURJPY, GBPJPY, etc.)
  if (/JPY$/.test(s)) {
    return { kind: "jpy", pipSize: 0.01, decimals: 3, label: "pips", pipValuePerLot: 9.1 };
  }
  // Metals: XAUUSD (gold), XAGUSD (silver). Must check BEFORE forex (XAUUSD
  // is 6 chars and would otherwise match the forex regex below).
  if (/^(XAU|XAG|XPT|XPD)/.test(s) || /GOLD|SILVER/.test(s) || s === "GC" || s === "SI") {
    return { kind: "metal", pipSize: 0.1, decimals: 2, label: "pts", pipValuePerLot: 10 };
  }
  // 6-char forex pair (EURUSD, GBPUSD, AUDUSD, NZDUSD, USDCHF, USDCAD…)
  if (s.length === 6 && /^[A-Z]{6}$/.test(s)) {
    return { kind: "forex", pipSize: 0.0001, decimals: 5, label: "pips", pipValuePerLot: 10 };
  }
  // Indices: US30 (^DJI), US500 (^GSPC), NAS100 (^IXIC), GER30, UK100, JP225
  if (/(USD|US500|US100|US30|GER30|UK100|JP225|NAS|SPX|DJ|DJI|GSPC|IXIC)/.test(s)) {
    return { kind: "index", pipSize: 1, decimals: 1, label: "pts", pipValuePerLot: 1 };
  }
  // Crypto: BTCUSD, ETHUSD, SOLUSD
  if (/^(BTC|ETH|SOL|XRP|ADA)/.test(s)) {
    return { kind: "crypto", pipSize: 1, decimals: 2, label: "$", pipValuePerLot: 1 };
  }
  // Default: treat as a stock (e.g. AAPL, TSLA)
  return { kind: "stock", pipSize: 0.01, decimals: 2, label: "$", pipValuePerLot: 1 };
}

// Distance in pips/points between two prices for an instrument.
export function pipsBetween(symbol: string, a: number, b: number): number {
  const meta = detectInstrument(symbol);
  return Math.round(((b - a) / meta.pipSize) * 100) / 100;
}

// Compute the $ risk amount for a trade: distance from entry to stop,
// × pip value × lots. Returns null if SL not set.
export function computeRiskAmount(
  symbol: string,
  entry: number,
  sl: number | null,
  lots: number
): number | null {
  if (sl == null || !isFinite(sl) || !isFinite(entry) || !isFinite(lots)) return null;
  const meta = detectInstrument(symbol);
  const dist = Math.abs(entry - sl);
  if (meta.kind === "metal") {
    // XAUUSD: 1 lot = 100 oz. Risk = |entry-sl| × 100 × lots.
    return Math.round(dist * 100 * lots * 100) / 100;
  }
  const pips = dist / meta.pipSize;
  return Math.round(pips * meta.pipValuePerLot * lots * 100) / 100;
}

// Compute the R-multiple: netProfit / riskAmount.
export function computeRMultiple(
  netProfit: number | null,
  risk: number | null
): number | null {
  if (netProfit == null || risk == null || risk === 0 || !isFinite(risk)) return null;
  return Math.round((netProfit / risk) * 100) / 100;
}

// Compute net profit from entry/exit/lots, accounting for direction + fees.
export function computeNetProfit(
  symbol: string,
  direction: "buy" | "sell",
  entry: number,
  exit: number,
  lots: number,
  commission = 0,
  swap = 0
): { gross: number; net: number; pips: number } | null {
  if (!isFinite(entry) || !isFinite(exit) || !isFinite(lots)) return null;
  const meta = detectInstrument(symbol);
  const dir = direction === "sell" ? -1 : 1;
  const priceDiff = (exit - entry) * dir;
  const pips = Math.round((priceDiff / meta.pipSize) * 100) / 100;
  let gross: number;
  if (meta.kind === "metal") {
    // Gold: 1 lot = 100 oz. Profit = priceDiff × 100 × lots.
    gross = priceDiff * 100 * lots;
  } else {
    gross = (priceDiff / meta.pipSize) * meta.pipValuePerLot * lots;
  }
  const net = gross - commission - swap;
  return {
    gross: Math.round(gross * 100) / 100,
    net: Math.round(net * 100) / 100,
    pips,
  };
}

// Compute % return on account equity.
export function computePctReturn(
  netProfit: number | null,
  equity: number | null
): number | null {
  if (netProfit == null || equity == null || equity === 0) return null;
  return Math.round((netProfit / equity) * 10000) / 100;
}

// Full computation pipeline — call on trade create/update to auto-fill
// pips, riskAmount, rMultiple, netProfit, grossProfit, pctReturn.
export function computeTradeMetrics(input: {
  symbol: string;
  direction: string;
  entry: number;
  exit?: number | null;
  sl?: number | null;
  tp?: number | null;
  lots: number;
  commission?: number;
  swap?: number;
  netProfit?: number | null; // if provided (broker import), use it; else compute
  equity?: number | null;
}): {
  pips: number | null;
  riskAmount: number | null;
  netProfit: number | null;
  grossProfit: number | null;
  rMultiple: number | null;
  pctReturn: number | null;
} {
  const {
    symbol, direction, entry, exit, sl, lots,
    commission = 0, swap = 0, netProfit: providedNet, equity = null,
  } = input;

  const dir = direction === "sell" ? "sell" : "buy";
  let netProfit = providedNet ?? null;
  let grossProfit: number | null = null;
  let pips: number | null = null;

  // If we have exit, compute pips + profit (unless broker already gave net).
  if (exit != null && isFinite(exit)) {
    const calc = computeNetProfit(symbol, dir as "buy" | "sell", entry, exit, lots, commission, swap);
    if (calc) {
      pips = calc.pips;
      grossProfit = calc.gross;
      if (netProfit == null) netProfit = calc.net;
    }
  }

  const risk = computeRiskAmount(symbol, entry, sl ?? null, lots);
  const r = computeRMultiple(netProfit, risk);
  const pct = computePctReturn(netProfit, equity);

  return {
    pips,
    riskAmount: risk,
    netProfit,
    grossProfit,
    rMultiple: r,
    pctReturn: pct,
  };
}
