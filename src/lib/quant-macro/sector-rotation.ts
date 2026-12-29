// Pure helpers for sector rotation. Shared by the API route and check scripts.

export interface Bar { date: string; close: number }

export const SECTOR_LABELS = ["Leading", "Emerging", "Cooling", "Lagging"] as const;

export function pctChange(bars: Bar[], daysBack: number): number | null {
  if (bars.length < 2) return null;
  const latest = bars[bars.length - 1].close;
  const idx = bars.length - 1 - daysBack;
  const baseIdx = idx < 0 ? 0 : idx;
  if (baseIdx === bars.length - 1) return null;
  const base = bars[baseIdx].close;
  if (!base) return null;
  return ((latest / base) - 1) * 100;
}

export function label(gap3m: number | null, gap1y: number | null): string {
  const b3 = gap3m != null && gap3m > 0;
  const b1 = gap1y != null && gap1y > 0;
  if (b3 && b1) return "Leading";
  if (b3 && !b1) return "Emerging";
  if (!b3 && b1) return "Cooling";
  return "Lagging";
}

export function relativeGap(sectorReturn: number | null, benchReturn: number | null): number | null {
  if (sectorReturn == null || benchReturn == null) return null;
  return sectorReturn - benchReturn;
}
