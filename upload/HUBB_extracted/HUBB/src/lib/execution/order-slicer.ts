// ─── TWAP / VWAP Order Slicing ─────────────────────────────────────────────
//
// Pure-TypeScript implementation of TWAP and VWAP execution algorithms. No
// external libraries. The two slicers partition a parent order into N child
// orders scheduled across a duration window, with the goal of minimising
// market impact + adverse selection.
//
// ── TWAP (Time-Weighted Average Price) ──────────────────────────────────
//
// Equal lot size per slice, evenly spaced in time. Best when:
//   • Volume profile is unknown / unstable.
//   • The trader wants to spread market impact evenly across the window.
//   • The order is small relative to ADV (so volume profile doesn't matter
//     much — the price won't move on us).
//
// ── VWAP (Volume-Weighted Average Price) ────────────────────────────────
//
// Lot size proportional to a historical volume profile (the vwapProfile[]
// array passed in SliceConfig). Higher-volume periods get larger slices
// because liquidity is better there → market impact is lower per lot.
//
// Best when:
//   • The trader has a reliable historical volume profile for the symbol
//     (e.g. EURUSD volume peaks at the London/NY overlap 12:00-16:00 UTC).
//   • The order is large enough that spreading it evenly would actually move
//     the price during low-volume windows.
//
// ── Public API ─────────────────────────────────────────────────────────
//
//   generateTWSlices(config)  → OrderSlice[]
//   generateVWAPSlices(config) → OrderSlice[]
//   executeSlices(slices, executeFn) → AsyncGenerator<ExecutionStatus>
//   computeSlippage(fills, benchmarkPrice) → { avgSlippage, totalSlippageCost, slippagePct }

// ── Types ────────────────────────────────────────────────────────────────

export interface SliceConfig {
  /** Total lot count to execute (e.g. 100 = 100 lots across all slices). */
  totalLots: number;
  /** Total execution duration in SECONDS (e.g. 3600 = 1 hour). */
  duration: number;
  /** Number of slices (child orders). Must be ≥ 1. */
  slices: number;
  /** Slicing algorithm. */
  method: "twap" | "vwap";
  /**
   * Volume profile for VWAP. Length must equal `slices`. Each entry is the
   * relative volume weight for that slice's window (e.g. [0.5, 1.0, 1.5, 1.0]
   * for a 4-slice VWAP where the 3rd window is 3x the first).
   *
   * For TWAP this is ignored. For VWAP, if omitted or all-zeros, the slicer
   * falls back to equal weighting (= TWAP behaviour).
   */
  vwapProfile?: number[];
  /**
   * Optional start time (ms since epoch). Defaults to Date.now() at call time.
   * Used to make schedules reproducible in tests / paper-trade replays.
   */
  startTime?: number;
}

export interface OrderSlice {
  /** Slice index (0-based). */
  index: number;
  /** Scheduled execution time (ms since epoch). */
  time: number;
  /** Lots in this slice. */
  lots: number;
  /** Price target — null for market orders (the typical case for TWAP/VWAP). */
  price: number | null;
  /** Slicing method used to generate this slice. */
  method: "twap" | "vwap";
  /**
   * For VWAP slices: the relative volume weight that produced this slice's
   * lot count. Null for TWAP.
   */
  volumeWeight?: number | null;
}

export interface FillResult {
  /** Which slice this fill corresponds to. */
  sliceIndex: number;
  /** Lots requested for this slice. */
  requestedLots: number;
  /** Lots actually filled (≤ requestedLots). */
  filledLots: number;
  /** Average fill price achieved for this slice. */
  fillPrice: number;
  /** Time the fill was reported (ms since epoch). */
  fillTime: number;
  /** Fill status. */
  status: "filled" | "partial" | "rejected";
}

export interface ExecutionStatus {
  /** Index of the most recently executed slice. */
  sliceIndex: number;
  /** Total lots filled so far. */
  filledLots: number;
  /** Total lots requested across all slices. */
  totalLots: number;
  /** Volume-weighted average fill price across all fills so far. */
  avgFillPrice: number;
  /** Slippage vs benchmark (signed). Set when a benchmark is provided. */
  slippageVsBenchmark: number | null;
  /** Completion percentage 0-100. */
  completionPct: number;
  /** All fills so far (cumulative). */
  fills: FillResult[];
  /** True once every slice has been processed. */
  done: boolean;
}

export interface SlippageResult {
  /** Volume-weighted average slippage per lot (signed). */
  avgSlippage: number;
  /** Total slippage cost = Σ (fillPrice − benchmark) × filledLots (signed). */
  totalSlippageCost: number;
  /** Slippage as a percentage of benchmark price (signed, e.g. 0.002 = 0.2%). */
  slippagePct: number;
  /** Volume-weighted average fill price. */
  avgFillPrice: number;
  /** Benchmark price used. */
  benchmarkPrice: number;
  /** Total lots filled. */
  totalFilledLots: number;
}

// ── Validation ──────────────────────────────────────────────────────────

function validateConfig(config: SliceConfig): void {
  if (!Number.isFinite(config.totalLots) || config.totalLots <= 0) {
    throw new Error(`SliceConfig.totalLots must be > 0, got ${config.totalLots}`);
  }
  if (!Number.isFinite(config.duration) || config.duration <= 0) {
    throw new Error(`SliceConfig.duration must be > 0, got ${config.duration}`);
  }
  if (!Number.isFinite(config.slices) || config.slices < 1) {
    throw new Error(`SliceConfig.slices must be ≥ 1, got ${config.slices}`);
  }
  if (config.slices > 1000) {
    throw new Error(`SliceConfig.slices must be ≤ 1000, got ${config.slices}`);
  }
}

// ── TWAP ──────────────────────────────────────────────────────────────────

/**
 * Generate TWAP slices: equal lot size per slice, evenly spaced in time.
 *
 * Each slice gets `totalLots / slices` lots (rounded to 2 decimals to preserve
 * precision). The first slice is scheduled at `startTime` (or Date.now()), and
 * subsequent slices are spaced `duration / (slices − 1)` seconds apart.
 *
 * For slices = 1, the single slice executes at startTime.
 *
 * Returned slices are sorted by time ascending (which equals index order).
 */
export function generateTWSlices(config: SliceConfig): OrderSlice[] {
  validateConfig(config);

  const start = config.startTime ?? Date.now();
  const n = Math.floor(config.slices);
  const lotsPerSlice = config.totalLots / n;

  // Time spacing: evenly distribute slices across the duration. With N slices
  // we want them at offsets {0, duration/(N-1), 2*duration/(N-1), ...} when N>1.
  // For N=1, the single slice executes at startTime.
  const stepSec = n > 1 ? config.duration / (n - 1) : 0;

  const slices: OrderSlice[] = [];
  for (let i = 0; i < n; i++) {
    const time = start + Math.round(i * stepSec * 1000);
    slices.push({
      index: i,
      time,
      lots: lotsPerSlice,
      price: null,
      method: "twap",
      volumeWeight: null,
    });
  }
  return slices;
}

// ── VWAP ──────────────────────────────────────────────────────────────────

/**
 * Generate VWAP slices: lot size proportional to a historical volume profile.
 *
 * The volume profile is the `vwapProfile[]` array (length = `slices`). Each
 * entry is the relative volume weight for that slice's time window. The
 * actual lot count for slice i is:
 *
 *   lots_i = totalLots × (profile_i / Σ profile)
 *
 * If `vwapProfile` is omitted, all-zero, or has wrong length, the function
 * falls back to equal weighting (= TWAP behaviour) with a console warning.
 *
 * Time spacing is the same as TWAP (evenly distributed across the duration).
 * For proper VWAP the caller should choose a `startTime` that aligns the
 * slice windows with the volume-profile windows (e.g. start at session open
 * so slice 0 = first 15 min, slice 1 = next 15 min, etc.).
 */
export function generateVWAPSlices(config: SliceConfig): OrderSlice[] {
  validateConfig(config);

  const start = config.startTime ?? Date.now();
  const n = Math.floor(config.slices);
  const stepSec = n > 1 ? config.duration / (n - 1) : 0;

  // Validate / fallback for the volume profile.
  let profile = config.vwapProfile;
  if (
    !Array.isArray(profile) ||
    profile.length !== n ||
    profile.every((v) => !Number.isFinite(v) || v <= 0)
  ) {
    // Fall back to equal weighting (= TWAP).
    profile = new Array(n).fill(1);
  } else {
    // Clamp negatives / NaNs to 0.
    profile = profile.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
  }

  const totalWeight = profile.reduce((s, v) => s + v, 0);
  if (totalWeight <= 0) {
    profile = new Array(n).fill(1);
  }
  const totalWeightFinal = profile.reduce((s, v) => s + v, 0);

  const slices: OrderSlice[] = [];
  let cumulativeLots = 0;
  for (let i = 0; i < n; i++) {
    const time = start + Math.round(i * stepSec * 1000);
    let lots: number;
    if (i === n - 1) {
      // Last slice: take the remainder so the total is exactly totalLots
      // (avoids floating-point drift across many slices).
      lots = config.totalLots - cumulativeLots;
    } else {
      lots = (config.totalLots * profile[i]) / totalWeightFinal;
      cumulativeLots += lots;
    }
    slices.push({
      index: i,
      time,
      lots,
      price: null,
      method: "vwap",
      volumeWeight: profile[i],
    });
  }
  return slices;
}

/**
 * Convenience: dispatch to generateTWSlices or generateVWAPSlices based on
 * `config.method`.
 */
export function generateSlices(config: SliceConfig): OrderSlice[] {
  return config.method === "vwap"
    ? generateVWAPSlices(config)
    : generateTWSlices(config);
}

// ── Execution ───────────────────────────────────────────────────────────────

/**
 * Wait helper — resolves after `ms` milliseconds. Cancellation via
 * AbortSignal isn't supported here (the function is meant to be awaited in
 * a fire-and-forget execution loop). Tests typically pass a fast clock
 * (startTime in the past) so the wait is a no-op.
 */
function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Execute a slice plan sequentially, yielding an ExecutionStatus after each
 * slice completes.
 *
 * The function:
 *   1. Sorts slices by scheduled time ascending (defensive — usually they
 *      already come sorted from the generators).
 *   2. For each slice: waits until its scheduled time (clamped to "now" if
 *      already passed), then calls `executeFn(slice)`.
 *   3. Aggregates the fill into the running totals.
 *   4. Yields the cumulative ExecutionStatus.
 *
 * The benchmark price (for slippage computation) is optional — when provided,
 * each yielded status includes `slippageVsBenchmark = avgFillPrice - benchmark`.
 * When omitted, `slippageVsBenchmark` is null.
 *
 * @param slices      Slice plan (from generateTWSlices / generateVWAPSlices).
 * @param executeFn   Async function that executes a single slice and returns
 *                    a FillResult. In production this would call the broker
 *                    API; in paper-trade mode it returns a simulated fill.
 * @param benchmark   Optional benchmark price (e.g. the arrival price when
 *                    the parent order was placed).
 */
export async function* executeSlices(
  slices: OrderSlice[],
  executeFn: (slice: OrderSlice) => Promise<FillResult>,
  benchmark?: number
): AsyncGenerator<ExecutionStatus> {
  // Sort by scheduled time ascending.
  const sorted = [...slices].sort((a, b) => a.time - b.time);

  let filledLots = 0;
  let totalNotional = 0; // Σ fillPrice × filledLots
  const totalLots = sorted.reduce((s, sl) => s + sl.lots, 0);
  const fills: FillResult[] = [];

  for (const slice of sorted) {
    // Wait until the scheduled time. If the schedule is in the past (e.g.
    // paper-trade replay with startTime = Date.now() - duration), this
    // resolves immediately.
    const waitMs = slice.time - Date.now();
    if (waitMs > 0) {
      await sleep(waitMs);
    }

    let fill: FillResult;
    try {
      fill = await executeFn(slice);
    } catch (e) {
      // Execution function threw — record as a rejected fill so the caller
      // can see the failure in the status stream.
      fill = {
        sliceIndex: slice.index,
        requestedLots: slice.lots,
        filledLots: 0,
        fillPrice: 0,
        fillTime: Date.now(),
        status: "rejected",
      };
      // Don't re-throw — we want the generator to continue with the next slice
      // so the caller sees the full execution trace. The error is logged
      // through the rejected fill status.
      console.error(
        `[executeSlices] slice ${slice.index} executeFn threw:`,
        e instanceof Error ? e.message : String(e)
      );
    }
    fills.push(fill);

    filledLots += fill.filledLots;
    totalNotional += fill.fillPrice * fill.filledLots;

    const avgFillPrice = filledLots > 0 ? totalNotional / filledLots : 0;
    const slippageVsBenchmark =
      benchmark != null && Number.isFinite(benchmark)
        ? avgFillPrice - benchmark
        : null;

    const completionPct =
      totalLots > 0 ? Math.min(100, (filledLots / totalLots) * 100) : 0;

    const isLastSlice = slice.index === sorted[sorted.length - 1].index;

    yield {
      sliceIndex: slice.index,
      filledLots,
      totalLots,
      avgFillPrice,
      slippageVsBenchmark,
      completionPct,
      fills: [...fills],
      done: isLastSlice,
    };
  }
}

// ── Slippage ──────────────────────────────────────────────────────────────

/**
 * Compute slippage statistics for a set of fills vs a benchmark price.
 *
 * The benchmark is typically the "arrival price" (the mid-price at the moment
 * the parent order was placed) or the VWAP over the execution window.
 *
 * Returned metrics:
 *   • avgSlippage        — volume-weighted avg fill price − benchmark
 *   • totalSlippageCost  — Σ (fillPrice − benchmark) × filledLots
 *   • slippagePct        — avgSlippage / benchmark × 100 (signed, in percent)
 *   • avgFillPrice       — volume-weighted average fill price
 *   • totalFilledLots    — Σ filledLots (for sanity-check)
 *
 * Negative slippage = favourable (we got filled below benchmark for a buy,
 * above for a sell — but the function returns the raw signed difference; the
 * caller interprets the sign based on direction).
 */
export function computeSlippage(
  fills: FillResult[],
  benchmarkPrice: number
): SlippageResult {
  if (!Number.isFinite(benchmarkPrice) || benchmarkPrice === 0) {
    throw new Error(
      `computeSlippage: benchmarkPrice must be a finite non-zero number, got ${benchmarkPrice}`
    );
  }

  let totalNotional = 0;
  let totalFilledLots = 0;
  let totalSlippageCost = 0;

  for (const f of fills) {
    if (f.status === "rejected" || f.filledLots <= 0) continue;
    totalNotional += f.fillPrice * f.filledLots;
    totalFilledLots += f.filledLots;
    totalSlippageCost += (f.fillPrice - benchmarkPrice) * f.filledLots;
  }

  const avgFillPrice = totalFilledLots > 0 ? totalNotional / totalFilledLots : 0;
  const avgSlippage = avgFillPrice - benchmarkPrice;
  const slippagePct = (avgSlippage / benchmarkPrice) * 100;

  return {
    avgSlippage,
    totalSlippageCost,
    slippagePct,
    avgFillPrice,
    benchmarkPrice,
    totalFilledLots,
  };
}
