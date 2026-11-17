// ============================================================
// QuantForge – Parameter Heatmap Grid Builder
//
// Takes the results of a 2-parameter grid optimization and builds a 2D
// heatmap matrix: x-axis = param1 values, y-axis = param2 values, cell
// value = Sharpe ratio. The result is ready to render as a colored grid
// (green = high Sharpe, red = low Sharpe) and includes a per-parameter
// sensitivity analysis (how much Sharpe changes when each parameter
// moves ±1 step from its neighbour).
// ============================================================

import type { OptimizationResult } from '@/lib/backtest/types';

// ── Public types ─────────────────────────────────────────────

export interface HeatmapCell {
  /** X-axis parameter value (param1). */
  x: number;
  /** Y-axis parameter value (param2). */
  y: number;
  /** Sharpe ratio at this (x, y) combination. */
  sharpe: number;
  /** Total return at this combination. */
  returnPct: number;
  /** Maximum drawdown at this combination. */
  drawdown: number;
  /** Number of trades at this combination. */
  trades: number;
}

export interface HeatmapSensitivity {
  paramName: string;
  /** Mean absolute change in Sharpe when this parameter moves ±1 step. */
  sharpeDelta: number;
  /** Mean Sharpe when this parameter is at its minimum value. */
  lowSharpe: number;
  /** Mean Sharpe when this parameter is at its maximum value. */
  highSharpe: number;
  /** Number of distinct values this parameter takes on the grid. */
  numSteps: number;
}

export interface HeatmapGrid {
  paramNameX: string;
  paramNameY: string;
  xLabels: number[];
  yLabels: number[];
  cells: HeatmapCell[];
  bestCell: { x: number; y: number; sharpe: number };
  /** Per-parameter sensitivity analysis. */
  sensitivities: HeatmapSensitivity[];
  /** Min/max Sharpe across the grid — useful for color scaling. */
  sharpeRange: { min: number; max: number };
}

// ── Helpers ──────────────────────────────────────────────────

function uniqueSorted(values: number[]): number[] {
  const set = new Set(values);
  return Array.from(set).sort((a, b) => a - b);
}

function mean(arr: number[]): number {
  if (arr.length === 0) return 0;
  return arr.reduce((s, v) => s + v, 0) / arr.length;
}

// ── Main entry point ─────────────────────────────────────────

/**
 * Build a 2D heatmap grid from optimization results.
 *
 * The function picks the first two parameter names from the results' params
 * objects and constructs a grid where:
 *   - x-axis = unique values of the first parameter (sorted ascending)
 *   - y-axis = unique values of the second parameter (sorted ascending)
 *   - cell value = Sharpe ratio of that parameter combination
 *
 * Cells with no matching optimization result are filled with zeros
 * (Sharpe 0, return 0, drawdown 0, trades 0).
 *
 * Sensitivity is computed per-parameter: for each parameter we look at the
 * mean Sharpe across all cells at each parameter value, then take the mean
 * absolute Sharpe change between adjacent parameter values — a high value
 * means the strategy is sensitive to that parameter (which can indicate
 * either overfitting or a real signal).
 */
export function buildHeatmapGrid(results: OptimizationResult[]): HeatmapGrid {
  if (!results || results.length === 0) {
    return {
      paramNameX: '',
      paramNameY: '',
      xLabels: [],
      yLabels: [],
      cells: [],
      bestCell: { x: 0, y: 0, sharpe: 0 },
      sensitivities: [],
      sharpeRange: { min: 0, max: 0 },
    };
  }

  // Gather all parameter names that appear across the results.
  const allParamNames = new Set<string>();
  for (const r of results) {
    if (r?.params) {
      for (const k of Object.keys(r.params)) allParamNames.add(k);
    }
  }
  const paramNamesArr = Array.from(allParamNames);

  // Pick the first two parameter names. If only one parameter exists, pad
  // with a synthetic second axis so the grid is still 2D.
  let paramNameX: string;
  let paramNameY: string;
  if (paramNamesArr.length >= 2) {
    [paramNameX, paramNameY] = paramNamesArr;
  } else if (paramNamesArr.length === 1) {
    paramNameX = paramNamesArr[0];
    paramNameY = '__y_dummy__';
  } else {
    paramNameX = 'param1';
    paramNameY = 'param2';
  }

  // Collect unique sorted values for each axis.
  const xValues = uniqueSorted(
    results.map((r) => (r.params?.[paramNameX] ?? 0) as number),
  );
  const yValues = uniqueSorted(
    results.map((r) => (r.params?.[paramNameY] ?? 0) as number),
  );

  // Build cell lookup keyed by `${xIdx},${yIdx}` — keep the best Sharpe for
  // duplicate (x, y) combinations.
  const cellMap = new Map<string, OptimizationResult>();
  for (const r of results) {
    const xVal = (r.params?.[paramNameX] ?? 0) as number;
    const yVal = (r.params?.[paramNameY] ?? 0) as number;
    const xIdx = xValues.indexOf(xVal);
    const yIdx = yValues.indexOf(yVal);
    if (xIdx < 0 || yIdx < 0) continue;
    const key = `${xIdx},${yIdx}`;
    const existing = cellMap.get(key);
    if (!existing || r.sharpeRatio > existing.sharpeRatio) {
      cellMap.set(key, r);
    }
  }

  // Build the flat cells array + track best cell.
  const cells: HeatmapCell[] = [];
  let best: HeatmapCell | null = null;
  for (let yi = 0; yi < yValues.length; yi++) {
    for (let xi = 0; xi < xValues.length; xi++) {
      const r = cellMap.get(`${xi},${yi}`);
      const cell: HeatmapCell = {
        x: xValues[xi],
        y: yValues[yi],
        sharpe: r?.sharpeRatio ?? 0,
        returnPct: r?.totalReturn ?? 0,
        drawdown: r?.maxDrawdown ?? 0,
        trades: r?.metrics?.totalTrades ?? 0,
      };
      cells.push(cell);
      if (!best || cell.sharpe > best.sharpe) {
        best = cell;
      }
    }
  }

  // Per-parameter sensitivity.
  const sensitivities: HeatmapSensitivity[] = [];
  const axisParams: { name: string; values: number[] }[] = [
    { name: paramNameX, values: xValues },
    { name: paramNameY, values: yValues },
  ];
  for (const { name, values } of axisParams) {
    if (!name || name.startsWith('__')) {
      // Skip dummy axes — they have no real sensitivity meaning.
      sensitivities.push({
        paramName: name,
        sharpeDelta: 0,
        lowSharpe: cells.length > 0 ? cells[0].sharpe : 0,
        highSharpe: cells.length > 0 ? cells[0].sharpe : 0,
        numSteps: values.length,
      });
      continue;
    }
    if (values.length < 2) {
      const single = cells.length > 0 ? cells[0].sharpe : 0;
      sensitivities.push({
        paramName: name,
        sharpeDelta: 0,
        lowSharpe: single,
        highSharpe: single,
        numSteps: values.length,
      });
      continue;
    }
    // Mean Sharpe at each value of this parameter.
    const sharpesByValue = new Map<number, number[]>();
    for (const cell of cells) {
      const val = name === paramNameX ? cell.x : cell.y;
      const arr = sharpesByValue.get(val) ?? [];
      arr.push(cell.sharpe);
      sharpesByValue.set(val, arr);
    }
    const meanSharpeByValue: number[] = values.map((v) => {
      const arr = sharpesByValue.get(v) ?? [];
      return mean(arr);
    });
    let deltaSum = 0;
    let deltaCount = 0;
    for (let i = 1; i < meanSharpeByValue.length; i++) {
      deltaSum += Math.abs(meanSharpeByValue[i] - meanSharpeByValue[i - 1]);
      deltaCount++;
    }
    const sharpeDelta = deltaCount > 0 ? deltaSum / deltaCount : 0;
    sensitivities.push({
      paramName: name,
      sharpeDelta,
      lowSharpe: meanSharpeByValue[0] ?? 0,
      highSharpe: meanSharpeByValue[meanSharpeByValue.length - 1] ?? 0,
      numSteps: values.length,
    });
  }

  const sharpeValues = cells.map((c) => c.sharpe);
  const sharpeMin = sharpeValues.length > 0 ? Math.min(...sharpeValues) : 0;
  const sharpeMax = sharpeValues.length > 0 ? Math.max(...sharpeValues) : 0;

  return {
    paramNameX,
    paramNameY,
    xLabels: xValues,
    yLabels: yValues,
    cells,
    bestCell: best
      ? { x: best.x, y: best.y, sharpe: best.sharpe }
      : { x: 0, y: 0, sharpe: 0 },
    sensitivities,
    sharpeRange: { min: sharpeMin, max: sharpeMax },
  };
}
