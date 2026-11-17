import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

// ── SAFE NUMBER FORMATTING — Handles null, undefined, NaN gracefully ──

/**
 * Format a number safely. Handles null, undefined, and NaN.
 * @param n - Number to format (can be null/undefined)
 * @param decimals - Decimal places (default 2)
 * @returns Formatted string or '—' for invalid values
 */
export function formatNumber(n: number | null | undefined, decimals: number = 2): string {
  if (n === null || n === undefined) return '—';
  if (typeof n !== 'number' || isNaN(n)) return '—';
  if (!isFinite(n)) return n > 0 ? '∞' : '-∞';

  if (Math.abs(n) >= 1e6) return (n / 1e6).toFixed(1) + 'M';
  if (Math.abs(n) >= 1e3) return (n / 1e3).toFixed(1) + 'K';
  return n.toFixed(decimals);
}

/**
 * Format as percentage safely. Handles null, undefined, and NaN.
 * @param n - Number to format as percentage (can be null/undefined)
 * @param decimals - Decimal places (default 2)
 * @returns Formatted percentage string or '—' for invalid values
 */
export function formatPercent(n: number | null | undefined, decimals: number = 2): string {
  if (n === null || n === undefined) return '—%';
  if (typeof n !== 'number' || isNaN(n)) return '—%';
  if (!isFinite(n)) return n > 0 ? '∞%' : '-∞%';

  return (n * 100).toFixed(decimals) + '%';
}

/**
 * Format as currency safely. Handles null, undefined, and NaN.
 * @param n - Number to format as currency (can be null/undefined)
 * @returns Formatted currency string or '—' for invalid values
 */
export function formatCurrency(n: number | null | undefined, decimals: number = 2): string {
  if (n === null || n === undefined) return '$—';
  if (typeof n !== 'number' || isNaN(n)) return '$—';
  if (!isFinite(n)) return n > 0 ? '$∞' : '-$∞';

  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(n);
}

/** Safely get a nested property that might not exist */
export function safeGet<T>(obj: any, path: string, fallback: T): T {
  try {
    const keys = path.split('.');
    let current = obj;
    for (const key of keys) {
      if (current === null || current === undefined) return fallback;
      current = current[key];
    }
    return current ?? fallback;
  } catch {
    return fallback;
  }
}

/** Safely format a date that might be invalid */
export function safeDateFormat(dateStr: string | null | undefined, format: 'short' | 'long' = 'short'): string {
  if (!dateStr) return '—';
  try {
    const date = new Date(dateStr);
    if (isNaN(date.getTime())) return '—';
    if (format === 'long') {
      return date.toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
    }
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  } catch {
    return '—';
  }
}

/** Clamp a number between min and max */
export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** Check if value is a valid finite number */
export function isValidNumber(n: unknown): n is number {
  return typeof n === 'number' && isFinite(n) && !isNaN(n);
}
