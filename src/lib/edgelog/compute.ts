// EdgeLog Go — shared trade computation helpers.
// Auto-calculates R-multiple, pips, % return — JeaFx's "the journal should
// compute these for you" requirement. Instrument-aware (forex pips, gold pts,
// index/crypto raw points).

export interface InstrumentMeta {
  kind: 'forex' | 'jpy' | 'metal' | 'index' | 'crypto' | 'stock'
  pipSize: number // smallest price increment that = 1 pip/point
  decimals: number
  label: string // "pips" | "pts" | "$"
}

export function detectInstrument(symbol: string): InstrumentMeta {
  const s = symbol.toUpperCase().replace('/', '').replace('-', '')
  if (/JPY$/.test(s)) return { kind: 'jpy', pipSize: 0.01, decimals: 3, label: 'pips' }
  if (s.length === 6 && /^[A-Z]{6}$/.test(s)) return { kind: 'forex', pipSize: 0.0001, decimals: 5, label: 'pips' }
  if (/^(XAU|XAG|XPT|XPD)/.test(s) || /GOLD|SILVER/.test(s)) return { kind: 'metal', pipSize: 0.1, decimals: 2, label: 'pts' }
  if (/(USD|US500|US100|US30|GER30|UK100|JP225|NAS|SPX|DJ)/.test(s)) return { kind: 'index', pipSize: 1, decimals: 1, label: 'pts' }
  if (/^(BTC|ETH|SOL|XRP|ADA)/.test(s)) return { kind: 'crypto', pipSize: 1, decimals: 2, label: '$' }
  return { kind: 'stock', pipSize: 0.01, decimals: 2, label: '$' }
}

// Distance in pips/points between two prices for an instrument.
export function pipsBetween(symbol: string, a: number, b: number): number {
  const meta = detectInstrument(symbol)
  return Math.round(((b - a) / meta.pipSize) * 100) / 100
}

// Approximate pip value per lot. For a demo journal this is a reasonable
// approximation; a production build would use broker contract specs.
export function pipValuePerLot(symbol: string): number {
  const meta = detectInstrument(symbol)
  switch (meta.kind) {
    case 'forex': return 10 // standard lot, USD account
    case 'jpy': return 9.1 // approx, varies with USDJPY rate
    case 'metal': return 1 // XAU: 1 lot = 100 oz, $1 move = $100 → treat 0.1 = $10... use $ per 0.1pt
    case 'index': return 1 // $1 per point per lot (varies by broker)
    case 'crypto': return 1
    default: return 1
  }
}

// Compute risk amount ($) from entry, SL, lots, symbol.
export function riskAmount(symbol: string, entry: number, sl: number | null, lots: number): number | null {
  if (sl == null || !isFinite(sl) || !isFinite(entry) || !isFinite(lots)) return null
  const meta = detectInstrument(symbol)
  const dist = Math.abs(entry - sl)
  if (meta.kind === 'metal') {
    // XAU: 1 lot = 100 oz; risk = dist(oz) * 100 * lots
    return Math.round(dist * 100 * lots * 100) / 100
  }
  const pips = dist / meta.pipSize
  return Math.round(pips * pipValuePerLot(symbol) * lots * 100) / 100
}

// Compute R-multiple: netProfit / riskAmount.
export function rMultiple(netProfit: number | null, risk: number | null): number | null {
  if (netProfit == null || risk == null || risk === 0 || !isFinite(risk)) return null
  return Math.round((netProfit / risk) * 100) / 100
}

// % return on account equity.
export function pctReturn(netProfit: number | null, equity: number | null): number | null {
  if (netProfit == null || equity == null || equity === 0) return null
  return Math.round((netProfit / equity) * 10000) / 100
}

// Session label from a Date (UTC) — JeaFx / Dante trade London & NY.
export function sessionFor(date: Date): string {
  const h = date.getUTCHours()
  // Sydney 22:00–07:00, Asia 00:00–09:00, London 07:00–16:00, NY 12:00–21:00
  if (h >= 22 || h < 7) return 'Sydney'
  if (h >= 0 && h < 9) return 'Asia'
  if (h >= 7 && h < 16) return 'London'
  return 'New York'
}
