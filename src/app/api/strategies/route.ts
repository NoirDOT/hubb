import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextResponse } from 'next/server';
import { getAllStrategies, registerCustomStrategy, getCustomStrategies, unregisterCustomStrategy } from '@/lib/strategies/registry';
import { SYMBOL_PRESETS } from '@/lib/backtest/data';
import type { StrategyDefinition } from '@/lib/backtest/types';
import type { OHLCVBar, StrategySignal } from '@/lib/backtest/types';

// ============================================================
// INDICATOR CALCULATORS FOR IMPORTED STRATEGIES
// ============================================================

/** Simple EMA calculator */
function calculateEMA(bars: OHLCVBar[], period: number): number[] {
  const result: number[] = [];
  const multiplier = 2 / (period + 1);
  
  // Start with SMA for first value
  let sum = 0;
  for (let i = 0; i < bars.length; i++) {
    if (i < period - 1) {
      sum += bars[i].close;
      result.push(NaN); // Not enough data yet
    } else if (i === period - 1) {
      sum += bars[i].close;
      const sma = sum / period;
      result.push(sma);
    } else {
      const prevEma = result[i - 1];
      const ema = (bars[i].close - prevEma) * multiplier + prevEma;
      result.push(ema);
    }
  }
  return result;
}

/** Parabolic SAR calculator */
function calculateSAR(bars: OHLCVBar[], acceleration: number = 0.02, maximum: number = 0.2): { sar: number[]; isUptrend: boolean[] } {
  const sar: number[] = [];
  const isUptrend: boolean[] = [];
  
  if (bars.length < 5) return { sar: new Array(bars.length).fill(NaN), isUptrend: new Array(bars.length).fill(true) };
  
  let af = acceleration; // acceleration factor
  let ep = bars[0].low; // extreme point
  let sarVal = bars[0].high; // start with high (assume downtrend first, then flip)
  let uptrend = true; // start assuming uptrend
  
  // Initialize with first few bars
  for (let i = 0; i < Math.min(2, bars.length); i++) {
    sar.push(NaN);
    isUptrend.push(true);
  }
  
  // Start SAR calculation from bar 2
  if (bars.length > 2) {
    // Determine initial trend
    uptrend = bars[1].close > bars[0].close;
    ep = uptrend ? bars[1].high : bars[1].low;
    sarVal = uptrend ? bars[0].low : bars[0].high;
    af = acceleration;
    
    for (let i = 2; i < bars.length; i++) {
      sar.push(sarVal);
      isUptrend.push(uptrend);
      
      const bar = bars[i];
      
      if (uptrend) {
        // Uptrend: SAR should be below price
        sarVal = sarVal + af * (ep - bar.close);
        
        // Check for trend reversal (SAR penetrates low)
        if (sarVal > bar.low) {
          uptrend = false;
          sarVal = ep; // SAR becomes previous extreme point
          ep = bar.low;
          af = acceleration;
        } else {
          // Update extreme point if new high
          if (bar.high > ep) {
            ep = bar.high;
            af = Math.min(af + acceleration, maximum);
          }
          // SAR can't be higher than last two lows
          sarVal = Math.min(sarVal, Math.min(bar.low, bars[i-1].low));
        }
      } else {
        // Downtrend: SAR should be above price
        sarVal = sarVal + af * (ep - bar.close);
        
        // Check for trend reversal (SAR penetrates high)
        if (sarVal < bar.high) {
          uptrend = true;
          sarVal = ep;
          ep = bar.high;
          af = acceleration;
        } else {
          // Update extreme point if new low
          if (bar.low < ep) {
            ep = bar.low;
            af = Math.min(af + acceleration, maximum);
          }
          // SAR can't be lower than last two highs
          sarVal = Math.max(sarVal, Math.max(bar.high, bars[i-1].high));
        }
      }
    }
  }
  
  return { sar, isUptrend };
}

/** Bollinger Bands */
function calculateBollingerBands(bars: OHLCVBar[], period: number = 20, stdDev: number = 2): { upper: number[]; middle: number[]; lower: number[] } {
  const middle = calculateEMA(bars, period);
  const upper: number[] = [];
  const lower: number[] = [];
  
  for (let i = 0; i < bars.length; i++) {
    if (i < period - 1 || isNaN(middle[i])) {
      upper.push(NaN);
      lower.push(NaN);
      continue;
    }
    
    // Calculate standard deviation over lookback period
    const startIdx = Math.max(0, i - period + 1);
    const slice = bars.slice(startIdx, i + 1).map(b => b.close);
    const mean = middle[i];
    const variance = slice.reduce((sum, val) => sum + Math.pow(val - mean, 2), 0) / period;
    const sd = Math.sqrt(variance);
    
    upper.push(mean + stdDev * sd);
    lower.push(mean - stdDev * sd);
  }
  
  return { upper, middle, lower };
}

/** Keltner Channels */
function calculateKeltnerChannels(bars: OHLCVBar[], emaPeriod: number = 20, atrPeriod: number = 10): { upper: number[]; middle: number[]; lower: number[] } {
  const middle = calculateEMA(bars, emaPeriod);
  const upper: number[] = [];
  const lower: number[] = [];
  
  // Calculate ATR (simplified True Range)
  const tr: number[] = [0]; // First TR is 0
  for (let i = 1; i < bars.length; i++) {
    const highLow = bars[i].high - bars[i].low;
    const highClose = Math.abs(bars[i].high - bars[i-1].close);
    const lowClose = Math.abs(bars[i].low - bars[i-1].close);
    tr.push(Math.max(highLow, highClose, lowClose));
  }
  
  // Smooth ATR with EMA
  const atrMultiplier = 2 / (atrPeriod + 1);
  const atr: number[] = [0];
  let atrEma = tr[0];
  for (let i = 1; i < bars.length; i++) {
    atrEma = (tr[i] - atrEma) * atrMultiplier + atrEma;
    atr.push(atrEma * 1.5); // Keltner uses 1.5x ATR
  }
  
  for (let i = 0; i < bars.length; i++) {
    if (isNaN(middle[i])) {
      upper.push(NaN);
      lower.push(NaN);
    } else {
      upper.push(middle[i] + atr[i]);
      lower.push(middle[i] - atr[i]);
    }
  }
  
  return { upper, middle, lower };
}

/** Squeeze indicator: returns 0 when squeezing, 1 when released */
function calculateSqueeze(bars: OHLCVBar[], period: number = 20): number[] {
  const bb = calculateBollingerBands(bars, period);
  const kc = calculateKeltnerChannels(bars, period);
  
  const squeeze: number[] = [];
  for (let i = 0; i < bars.length; i++) {
    if (isNaN(bb.lower[i]) || isNaN(kc.lower[i])) {
      squeeze.push(NaN);
    } else {
      // Squeeze is ON when BB inside KC (volatility compression)
      const bbWidth = bb.upper[i] - bb.lower[i];
      const kcWidth = kc.upper[i] - kc.lower[i];
      // Return 0 when squeezing (BB inside KC), 1 when released
      squeeze.push(bbWidth <= kcWidth ? 0 : 1);
    }
  }
  
  return squeeze;
}

// ============================================================
// RULE ENGINE - Parses and executes strategy rules
// ============================================================

interface ParsedRule {
  id: string;
  description: string;
  left: string;       // indicator name or 'close', 'bars_held'
  op: string;         // operator
  right: string;      // indicator name or numeric value
}

interface IndicatorState {
  values: Map<string, number[]>;  // indicator name -> values per bar
}

/** Build indicator state from strategy indicators config */
function buildIndicatorState(
  bars: OHLCVBar[], 
  indicators: Array<{ id: string; type: string; period?: number; acceleration?: number; maximum?: number }>
): IndicatorState {
  const values = new Map<string, number[]>();
  
  for (const ind of indicators) {
    switch (ind.type.toUpperCase()) {
      case 'EMA':
        values.set(ind.id, calculateEMA(bars, ind.period ?? 20));
        break;
      case 'SAR':
        const sarResult = calculateSAR(bars, ind.acceleration ?? 0.02, ind.maximum ?? 0.2);
        values.set(ind.id, sarResult.sar);
        break;
      case 'SQUEEZE':
        values.set(ind.id, calculateSqueeze(bars, ind.period ?? 20));
        break;
      case 'RSI':
        // Simplified RSI
        values.set(ind.id, calculateRSI(bars, ind.period ?? 14));
        break;
      default:
        console.log(`[RuleEngine] Unknown indicator type: ${ind.type}`);
    }
  }
  
  return { values };
}

/** RSI Calculator */
function calculateRSI(bars: OHLCVBar[], period: number = 14): number[] {
  const rsi: number[] = [];
  let avgGain = 0;
  let avgLoss = 0;
  
  for (let i = 0; i < bars.length; i++) {
    if (i === 0) {
      rsi.push(50); // Neutral start
      continue;
    }
    
    const change = bars[i].close - bars[i-1].close;
    const gain = change > 0 ? change : 0;
    const loss = change < 0 ? -change : 0;
    
    if (i <= period) {
      avgGain += gain;
      avgLoss += loss;
      if (i === period) {
        avgGain /= period;
        avgLoss /= period;
      }
      rsi.push(50);
    } else {
      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;
      
      if (avgLoss === 0) {
        rsi.push(100);
      } else {
        const rs = avgGain / avgLoss;
        rsi.push(100 - (100 / (1 + rs)));
      }
    }
  }
  
  return rsi;
}

/** Evaluate a single rule at a given bar index */
function evaluateRule(
  rule: ParsedRule,
  barIndex: number,
  bars: OHLCVBar[],
  state: IndicatorState,
  barsHeld: number
): boolean {
  
  // Get left value
  let leftVal: number;
  if (rule.left === 'close') {
    leftVal = barIndex >= 0 && barIndex < bars.length ? bars[barIndex].close : NaN;
  } else if (rule.left === 'bars_held') {
    leftVal = barsHeld;
  } else {
    const leftArr = state.values.get(rule.left);
    leftVal = leftArr && barIndex >= 0 && barIndex < leftArr.length ? leftArr[barIndex] : NaN;
  }
  
  // Get right value
  let rightVal: number;
  if (!isNaN(Number(rule.right))) {
    rightVal = Number(rule.right);
  } else if (rule.right === 'close') {
    rightVal = barIndex >= 0 && barIndex < bars.length ? bars[barIndex].close : NaN;
  } else {
    const rightArr = state.values.get(rule.right);
    rightVal = rightArr && barIndex >= 0 && barIndex < rightArr.length ? rightArr[barIndex] : NaN;
  }
  
  if (isNaN(leftVal) || isNaN(rightVal)) return false;
  
  // Apply operator
  switch (rule.op.toLowerCase()) {
    case 'greater_than':
    case 'gt':
      return leftVal > rightVal;
    case 'less_than':
    case 'lt':
      return leftVal < rightVal;
    case 'equal':
    case 'eq':
      return Math.abs(leftVal - rightVal) < 0.0001; // Float comparison tolerance
    case 'greater_than_equal':
    case 'gte':
      return leftVal >= rightVal;
    case 'less_than_equal':
    case 'lte':
      return leftVal <= rightVal;
    case 'cross_above':
      // Check if left crossed above right in this bar
      if (barIndex === 0) return false;
      let prevLeft: number, prevRight: number;
      if (rule.left === 'close') prevLeft = bars[barIndex - 1].close;
      else { const arr = state.values.get(rule.left); prevLeft = arr?.[barIndex - 1] ?? NaN; }
      if (rule.right === 'close') prevRight = bars[barIndex - 1].close;
      else if (!isNaN(Number(rule.right))) prevRight = Number(rule.right);
      else { const arr = state.values.get(rule.right); prevRight = arr?.[barIndex - 1] ?? NaN; }
      return prevLeft <= prevRight && leftVal > rightVal;
    case 'cross_below':
      if (barIndex === 0) return false;
      let pLeft: number, pRight: number;
      if (rule.left === 'close') pLeft = bars[barIndex - 1].close;
      else { const arr = state.values.get(rule.left); pLeft = arr?.[barIndex - 1] ?? NaN; }
      if (rule.right === 'close') pRight = bars[barIndex - 1].close;
      else if (!isNaN(Number(rule.right))) pRight = Number(rule.right);
      else { const arr = state.values.get(rule.right); pRight = arr?.[barIndex - 1] ?? NaN; }
      return pLeft >= pRight && leftVal < rightVal;
    default:
      console.log(`[RuleEngine] Unknown operator: ${rule.op}`);
      return false;
  }
}

/** Generate signals from parsed rules */
function generateSignalsFromRules(
  bars: OHLCVBar[],
  entryRules: ParsedRule[],
  exitRules: ParsedRule[],
  indicators: Array<{ id: string; type: string; period?: number; acceleration?: number; maximum?: number }>,
  params: Record<string, number>
): StrategySignal[] {
  
  const signals: StrategySignal[] = [];
  if (bars.length < 30 || entryRules.length === 0) return signals;
  
  // Build all required indicators
  const state = buildIndicatorState(bars, indicators);
  
  let positionOpenSince = -1; // Track when we entered for "bars_held" exit rules
  
  for (let i = 30; i < bars.length; i++) { // Skip warmup period
    const barsHeld = positionOpenSince >= 0 ? i - positionOpenSince : 0;
    
    // Check exit rules first (if in position)
    if (positionOpenSince >= 0 && exitRules.length > 0) {
      const allExitMatch = exitRules.every(rule => 
        evaluateRule(rule, i, bars, state, barsHeld)
      );
      
      if (allExitMatch) {
        signals.push({
          type: 'SELL',
          bar: bars[i],
          barIndex: i,
          reason: exitRules.map(r => r.description).join(' AND ')
        });
        positionOpenSince = -1; // Position closed
        continue; // Don't check entries on same bar
      }
    }
    
    // Check entry rules (only if not in position)
    if (positionOpenSince < 0) {
      const allEntryMatch = entryRules.every(rule =>
        evaluateRule(rule, i, bars, state, barsHeld)
      );
      
      if (allEntryMatch) {
        signals.push({
          type: 'BUY',
          bar: bars[i],
          barIndex: i,
          reason: entryRules.map(r => r.description).join(' AND ')
        });
        positionOpenSince = i; // Mark position open
      }
    }
  }
  
  return signals;
}

// ============================================================
// API ROUTES
// ============================================================

// ── GET: List all strategies (built-in + custom) ──────────────────
export async function GET() {
  try {
    const builtInStrategies = getAllStrategies().map(({ generate, ...rest }) => rest);
    const customStrategies = getCustomStrategies().map(({ generate, ...rest }) => rest);
    
    const strategies = [...builtInStrategies, ...customStrategies];
    const symbols = Object.entries(SYMBOL_PRESETS).map(
      ([symbol, { description }]) => ({
        symbol,
        description,
      })
    );

    return NextResponse.json({ 
      strategies, 
      symbols,
      customCount: customStrategies.length,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to load strategies';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

// ── POST: Import a new strategy from JSON ───────────────────────
export async function POST(request: Request) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  try {
    const body = await request.json();
    
    // Validate required fields
    if (!body.id || !body.name) {
      return NextResponse.json(
        { error: 'Missing required fields: id and name are required' },
        { status: 400 }
      );
    }

    // Check if strategy with same ID already exists
    const existing = getAllStrategies().find(s => s.id === body.id);
    const existingCustom = getCustomStrategies().find(s => s.id === body.id);
    
    if (existing || existingCustom) {
      return NextResponse.json(
        { error: `Strategy with ID "${body.id}" already exists` },
        { status: 409 }
      );
    }

    // Parse rules from JSON
    const entryRules: ParsedRule[] = (body.entryRules || []).map((r: any) => ({
      id: r.id || `e_${Math.random().toString(36).slice(2, 6)}`,
      description: r.description || '',
      left: r.left,
      op: r.op,
      right: String(r.right),
    }));
    
    const exitRules: ParsedRule[] = (body.exitRules || []).map((r: any) => ({
      id: r.id || `x_${Math.random().toString(36).slice(2, 6)}`,
      description: r.description || '',
      left: r.left,
      op: r.op,
      right: String(r.right),
    }));

    // Build the strategy definition from JSON
    const importedStrategy: StrategyDefinition & { _imported?: boolean; _source?: string } = {
      id: body.id,
      name: body.name,
      description: body.description || `Imported strategy: ${body.name}`,
      category: body.category || 'Imported',
      paramDefs: body.paramDefs || [],
      defaultParams: body.defaultParams || body.params || {},
      _imported: true,
      _source: 'json-import',
      
      // ✅ REAL IMPLEMENTATION - Generates signals from entryRules/exitRules
      generate: (bars, params) => {
        // Use params or fall back to defaults from JSON
        const effectiveParams = { ...(body.defaultParams || {}), ...params };
        
        // Override indicator periods from params if available
        const indicators = (body.indicators || []).map((ind: any) => ({
          ...ind,
          // Allow param overrides (e.g., emaPeriod -> 200)
          period: ind.type === 'EMA' ? (effectiveParams[ind.id?.replace('ema', '')?.replace('trend', '') + 'Period'] || effectiveParams.emaPeriod || ind.period) :
                 ind.type === 'SQUEEZE' ? (effectiveParams.squeezePeriod || ind.period) :
                 ind.period,
          acceleration: effectiveParams.sarStep || ind.acceleration,
          maximum: effectiveParams.sarMax || ind.maximum,
        }));
        
        console.log(`[Strategy ${body.id}] Generating signals with ${entryRules.length} entry rules, ${exitRules.length} exit rules`);
        console.log(`[Strategy ${body.id}] Indicators:`, indicators.map((i: any) => `${i.type}(${i.period || i.acceleration})`).join(', '));
        
        return generateSignalsFromRules(bars, entryRules, exitRules, indicators, effectiveParams);
      },
    };

    // Register the custom strategy
    registerCustomStrategy(importedStrategy);

    console.log(`[Strategy Import] Successfully imported strategy: ${body.id} (${body.name})`);
    console.log(`[Strategy Import] Entry rules: ${entryRules.length}, Exit rules: ${exitRules.length}`);

    return NextResponse.json({
      success: true,
      message: `Strategy "${body.name}" imported successfully`,
      strategy: {
        id: importedStrategy.id,
        name: importedStrategy.name,
        category: importedStrategy.category,
        description: importedStrategy.description,
        paramDefs: importedStrategy.paramDefs,
        defaultParams: importedStrategy.defaultParams,
      },
    });

  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to import strategy';
    console.error('[Strategy Import Error]', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

// ── DELETE: Remove a custom strategy ─────────────────────────────
export async function DELETE(request: Request) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    
    if (!id) {
      return NextResponse.json(
        { error: 'Missing strategy ID parameter' },
        { status: 400 }
      );
    }

    const removed = unregisterCustomStrategy(id);
    
    if (!removed) {
      return NextResponse.json(
        { error: `Strategy "${id}" not found or is a built-in strategy (cannot remove)` },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      message: `Strategy "${id}" removed`,
    });

  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to remove strategy';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
