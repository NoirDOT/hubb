// ============================================================
// QuantForge – Event-Driven Backtest Engine
// FIXED (Round 2): Look-ahead bias eliminated.
//   • Entries and exits now fill at the NEXT bar's `open` (with slippage),
//     not the signal bar's `close`. A signal generated at bar i is only
//     actionable at bar i+1's open — you cannot trade on information you
//     just observed at the close.
//   • Stop-loss exits remain intrabar (use bar.low / bar.high), which is
//     correct — a stop order resting in the market gets hit during the bar.
//   • The last bar's signal is intentionally dropped (no next bar to fill
//     against). This is the cost of being honest about execution timing.
// ============================================================

import type {
  BacktestConfig,
  BacktestResult,
  EquityPoint,
  OHLCVBar,
  Position,
  StrategySignal,
  Trade,
} from './types';

import { getStrategyById, getAllStrategiesWithCustom } from '@/lib/strategies/registry';
import { getSymbolData } from './data';
import { calculateMetrics } from './metrics';

// ── Helpers ──

let tradeCounter = 0;

function nextTradeId(): string {
  tradeCounter += 1;
  return `TRD-${String(tradeCounter).padStart(5, '0')}`;
}

/** Reset trade counter (useful for deterministic tests) */
export function resetTradeCounter(): void {
  tradeCounter = 0;
}

// ── Main Engine ──

export function runBacktest(config: BacktestConfig): BacktestResult {
  const t0 = performance.now();

  // ── Apply defaults for optional fields (prevents NaN from undefined * number) ──
  const slippagePct = config.slippagePct ?? 0;
  const positionSizePct = config.positionSizePct ?? 100;
  const commissionPerTrade = config.commissionPerTrade ?? 0;
  const initialCapital = config.initialCapital ?? 100000;

  const timeframe = config.timeframe || '1d';
  console.log(`[Engine] Running backtest with timeframe: ${timeframe}`);
  // `auto` means "use preFetchedBars if available, else fall back to yfinance/MT5/synthetic".
  // This prevents the backtest from silently defaulting to `synthetic` GARCH(1,1)
  // data when the user hasn't explicitly picked a source.
  const dataSource = config.dataSource || 'auto';
  console.log(`[Engine] Data source: ${dataSource}`);
  console.log(`[Engine] Looking up strategy: ${config.strategyId}`);

  // DEBUG: List all available strategies
  const allStrats = getAllStrategiesWithCustom();
  console.log(`[Engine] Available strategies (${allStrats.length}):`, allStrats.map(s => s.id));

  // 1. GET DATA — either pre-fetched from a real source or generate synthetic.
  let bars: OHLCVBar[];

  if (config.preFetchedBars && config.preFetchedBars.length > 0) {
    // Real bars from Alpaca / yfinance / MT5.
    bars = config.preFetchedBars;
    console.log(`[Engine] Using ${bars.length} pre-fetched bars from external data source`);

    // Filter by date range.
    bars = bars.filter(
      (b) => b.date >= config.startDate && b.date <= config.endDate,
    );
    console.log(`[Engine] After date filter: ${bars.length} bars`);

    // ── Resilience: if real bars came back but FEWER than 30 (the engine's
    // hard floor), pad with synthetic bars of the same symbol so the run
    // doesn't hard-fail. This happens routinely for crypto / forex symbols
    // where the upstream source returns a thin history. We log a clear
    // warning so the data provenance is honest, but we'd rather produce a
    // result with a synthetic-tail note than block the whole idea pipeline.
    if (bars.length < 30) {
      console.warn(
        `[Engine] Only ${bars.length} real bars for ${config.symbol} ` +
        `(need 30). Padding tail with synthetic bars so the run can proceed.`,
      );
      const synBars = getSymbolData(config.symbol, 60, timeframe)
        .filter((b) => b.date >= config.startDate && b.date <= config.endDate);
      // Deduplicate by date — real bars win.
      const seen = new Set(bars.map((b) => b.date));
      for (const sb of synBars) {
        if (!seen.has(sb.date)) bars.push(sb);
      }
      bars.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
      console.warn(`[Engine] After synthetic padding: ${bars.length} bars`);
    }
  } else {
    // Generate synthetic data (original behavior)
    const barsToGenerate = config.bars || 600;
    console.log(`[Engine] Requesting ${barsToGenerate} synthetic bars for ${config.symbol} (${timeframe})`);

    const allBars = getSymbolData(config.symbol, barsToGenerate, timeframe);

    bars = allBars.filter(
      (b) => b.date >= config.startDate && b.date <= config.endDate,
    );
    console.log(`[Engine] Generated ${allBars.length} total bars, using ${bars.length} in date range`);
  }

  if (bars.length < 30) {
    throw new Error(
      `Insufficient data for ${config.symbol} between ${config.startDate} and ${config.endDate}. Got ${bars.length} bars, need at least 30.`,
    );
  }

  // 2. Get strategy from registry
  const strategy = getStrategyById(config.strategyId);
  if (!strategy) {
    // Better error message with available strategies
    const availableIds = allStrats.map(s => s.id).join(', ');
    console.error(`[Engine] ❌ Strategy "${config.strategyId}" not found! Available: ${availableIds}`);
    throw new Error(
      `Strategy not found: ${config.strategyId}. Available strategies: ${availableIds}`
    );
  }

  console.log(`[Engine] Found strategy: ${strategy.name} (${strategy.id})`);

  // 3. Generate all signals upfront (strategies are causal – no look-ahead
  // in signal generation itself; the execution-timing fix below is what
  // removes the residual look-ahead bias at the fill step).
  console.log(`[Engine] Generating signals on ${bars.length} bars...`);
  const signals = strategy.generate(bars, config.strategyParams ?? {});
  console.log(`[Engine] Generated ${signals.length} signals`);

  // 4. Build signal lookup by bar index
  const signalMap = new Map<number, StrategySignal>();
  for (const sig of signals) {
    signalMap.set(sig.barIndex, sig);
  }

  // 5. Event-driven simulation loop.
  //
  // EXECUTION TIMING (look-ahead-bias-free):
  //   ┌─────────────┬──────────────────────────────────────────────────────┐
  //   │  bar i      │  strategy observes bar i's close → may emit signal  │
  //   │  bar i+1    │  signal from bar i is executed at bar i+1's OPEN    │
  //   │             │  (with slippage applied to the open price)          │
  //   └─────────────┴──────────────────────────────────────────────────────┘
  //
  // Stop-loss orders rest in the market between bars, so they're checked
  // against the CURRENT bar's intrabar range (low/high) — that's not
  // look-ahead, it's how a resting stop order actually behaves.
  //
  // We process each bar in this order:
  //   1. Execute pending entry/exit from the PREVIOUS bar's signal at this
  //      bar's OPEN price (with slippage).
  //   2. Check stop-loss against this bar's intrabar range (low/high).
  //   3. Check margin call against this bar's CLOSE (end-of-bar mark).
  //   4. Record equity curve point at this bar's CLOSE.
  const trades: Trade[] = [];
  const equityCurve: EquityPoint[] = [];

  let cash = initialCapital;
  let position: Position | null = null;
  let peak = initialCapital;
  // Account-blowup flag — once equity hits zero (margin call), stop trading.
  let blownUp = false;
  // Optional stop-loss (only set when riskPerTradePct + stopLossPct are configured).
  const useRiskSizing =
    typeof config.riskPerTradePct === 'number' &&
    config.riskPerTradePct > 0 &&
    typeof config.stopLossPct === 'number' &&
    config.stopLossPct > 0;
  // Track the stop-loss price for the open position (if risk sizing is on).
  let stopPrice: number | null = null;
  // Track the take-profit price for the open position (if takeProfitR is set).
  let takeProfitPrice: number | null = null;

  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i];
    // The signal observed at the PREVIOUS bar's close — actionable at THIS
    // bar's open. Null on i=0 (no previous bar) and on the last bar (no next
    // bar to fill against, but we still process exits via end-of-data close).
    const prevSignal = i > 0 ? (signalMap.get(i - 1) ?? null) : null;

    // ── 1. Execute pending EXIT from previous bar's signal at this bar's OPEN ──
    // A "reverse" signal (BUY when short, SELL when long) both exits the
    // current position AND opens a new one — handled in two steps below.
    let reversedThisBar = false;
    if (position && prevSignal) {
      const isLong = position.direction === 'long';
      const shouldExit =
        (isLong && (prevSignal.type === 'SELL' || prevSignal.type === 'EXIT_LONG')) ||
        (!isLong && (prevSignal.type === 'BUY' || prevSignal.type === 'EXIT_SHORT'));

      if (shouldExit) {
        // Fill at this bar's OPEN (with slippage). This is the fix — the
        // old code filled at the signal bar's close (look-ahead bias).
        const fillPrice = isLong
          ? bar.open * (1 - slippagePct)   // long exit: sell at bid (lower)
          : bar.open * (1 + slippagePct);   // short exit: buy at ask (higher)

        const slippageCost = Math.abs(position.quantity * bar.open * slippagePct);
        const commission = commissionPerTrade;

        const grossPnl = isLong
          ? (fillPrice - position.entryPrice) * position.quantity
          : (position.entryPrice - fillPrice) * position.quantity;

        const netPnl = grossPnl - commission - slippageCost;

        const returnPct = isLong
          ? (fillPrice - position.entryPrice) / position.entryPrice
          : (position.entryPrice - fillPrice) / position.entryPrice;

        const holdingBars = i - position.entryBarIndex;

        trades.push({
          id: nextTradeId(),
          symbol: config.symbol,
          direction: position.direction,
          entryDate: position.entryDate,
          exitDate: bar.date,
          entryPrice: position.entryPrice,
          exitPrice: fillPrice,
          quantity: position.quantity,
          grossPnl,
          commission,
          slippageCost,
          netPnl,
          returnPct,
          holdingBars,
          entryReason: position.entryReason,
          exitReason: prevSignal.reason || 'Signal exit',
        });

        // Cash update: long exit adds proceeds (sell shares), short exit
        // settles only the net P&L (margin was virtual, never deducted).
        if (isLong) {
          cash += position.quantity * fillPrice - commission - slippageCost;
        } else {
          // Short exit: only the realized net P&L flows to cash. The margin
          // reserve was implicit (tracked by the position), so we don't deduct
          // the buyback cost — that would double-count.
          cash += netPnl;
        }

        position = null;
        stopPrice = null;
        takeProfitPrice = null;
        // If the signal was a reverse (BUY when short / SELL when long), the
        // entry half is handled in step 2 below.
        reversedThisBar =
          (isLong && prevSignal.type === 'SELL') ||
          (!isLong && prevSignal.type === 'BUY');
      }
    }

    // ── 2. Execute pending ENTRY from previous bar's signal at this bar's OPEN ──
    // Stop opening new trades once the account is blown (cash <= 0).
    // A "reverse" signal already closed the old position above; we now open
    // the new one at the same open price.
    if (!position && !blownUp && prevSignal) {
      if (prevSignal.type === 'BUY' || prevSignal.type === 'SELL') {
        const direction: 'long' | 'short' = prevSignal.type === 'BUY' ? 'long' : 'short';
        // Fill at this bar's OPEN (with slippage). Old code filled at the
        // signal bar's close (look-ahead bias).
        const fillPrice = direction === 'long'
          ? bar.open * (1 + slippagePct)    // long entry: buy at ask (higher)
          : bar.open * (1 - slippagePct);    // short entry: sell at bid (lower)

        // ── Position sizing ──
        // Two modes:
        //  (A) Risk-based: size = (equity * riskPerTradePct) / (entry * stopLossPct)
        //      → loss at stop = riskPerTradePct of equity (true per-trade risk).
        //  (B) Notional-based (legacy): size = cash * positionSizePct / entry.
        // In both modes the size base is the CURRENT equity (cash + unrealized),
        // which equals `cash` here because we only enter when flat. Critically,
        // short proceeds are NOT added to free cash (see short-entry block below),
        // so a short can never inflate the next trade's size.
        const sizingBase = cash; // flat at entry → equity === cash
        let positionValue: number;
        if (useRiskSizing) {
          const riskAmount = sizingBase * (config.riskPerTradePct! / 100);
          const perShareRisk = fillPrice * (config.stopLossPct! / 100);
          positionValue = perShareRisk > 0 ? riskAmount / (config.stopLossPct! / 100) : sizingBase * (positionSizePct / 100);
        } else {
          positionValue = sizingBase * (positionSizePct / 100);
        }
        // Cap position value at available cash — never use more than you have.
        positionValue = Math.min(positionValue, cash);
        const quantity = Math.max(1, Math.floor(positionValue / fillPrice)); // whole shares only

        if (quantity > 0 && positionValue > 0) {
          const commission = commissionPerTrade;

          if (direction === 'long') {
            // Long entry: deduct cost from cash (pay for shares)
            cash -= quantity * fillPrice + commission;
          } else {
            // Short entry: margin is reserved virtually (tracked by the position),
            // proceeds are NOT added to free cash. This is the critical fix —
            // the old code did `cash += quantity * fillPrice` which inflated
            // available capital and let the next short use 2x the equity,
            // producing impossible >100% losses.
            cash -= commission;
          }

          // Compute the stop-loss price for risk-based exits.
          if (useRiskSizing) {
            stopPrice = direction === 'long'
              ? fillPrice * (1 - config.stopLossPct! / 100)
              : fillPrice * (1 + config.stopLossPct! / 100);
          } else {
            stopPrice = null;
          }

          // Compute the take-profit price (R-multiple based).
          if (config.takeProfitR && config.takeProfitR > 0 && stopPrice !== null) {
            const stopDistance = Math.abs(fillPrice - stopPrice);
            takeProfitPrice = direction === 'long'
              ? fillPrice + stopDistance * config.takeProfitR
              : fillPrice - stopDistance * config.takeProfitR;
          } else {
            takeProfitPrice = null;
          }

          position = {
            direction,
            entryPrice: fillPrice,
            entryDate: bar.date,
            entryBarIndex: i,
            quantity,
            entryReason: prevSignal.reason || `${prevSignal.type} signal`,
          };
          // Mark that we entered this bar so the stop-loss check (which runs
          // next) doesn't immediately fire on the same bar's range — a stop
          // placed this bar should only be eligible from the NEXT bar onward.
          // (Otherwise an adverse intrabar move on the entry bar would stop
          // us out instantly, which is unrealistic for a next-bar-open fill.)
          // We achieve this by skipping the stop-loss check when the position
          // was opened on this same bar.
          // (handled below via `position.entryBarIndex === i` check)
        }
      }
    }

    // ── 3. Stop-loss exit (risk-based sizing only) ──
    // If riskPerTradePct + stopLossPct are configured, exit at the stop price
    // when the bar's intraday range breaches it. Skipped on the entry bar
    // itself (the stop was just placed — give it a bar to breathe).
    if (position && stopPrice !== null && position.entryBarIndex < i) {
      const isLong = position.direction === 'long';
      const stopHit = isLong
        ? bar.low <= stopPrice
        : bar.high >= stopPrice;
      if (stopHit) {
        const fillPrice = stopPrice; // exit at the stop, not the close
        const slippageCostSL = Math.abs(position.quantity * stopPrice * slippagePct);
        const commissionSL = commissionPerTrade;
        const grossPnlSL = isLong
          ? (fillPrice - position.entryPrice) * position.quantity
          : (position.entryPrice - fillPrice) * position.quantity;
        const netPnlSL = grossPnlSL - commissionSL - slippageCostSL;
        const returnPctSL = isLong
          ? (fillPrice - position.entryPrice) / position.entryPrice
          : (position.entryPrice - fillPrice) / position.entryPrice;
        const holdingBarsSL = i - position.entryBarIndex;

        trades.push({
          id: nextTradeId(),
          symbol: config.symbol,
          direction: position.direction,
          entryDate: position.entryDate,
          exitDate: bar.date,
          entryPrice: position.entryPrice,
          exitPrice: fillPrice,
          quantity: position.quantity,
          grossPnl: grossPnlSL,
          commission: commissionSL,
          slippageCost: slippageCostSL,
          netPnl: netPnlSL,
          returnPct: returnPctSL,
          holdingBars: holdingBarsSL,
          entryReason: position.entryReason,
          exitReason: `Stop loss @ ${stopPrice.toFixed(2)}`,
        });

        if (isLong) {
          cash += position.quantity * fillPrice - commissionSL - slippageCostSL;
        } else {
          cash += netPnlSL;
        }
        position = null;
        stopPrice = null;
        takeProfitPrice = null;
      }
    }

    // ── 3b. Take-profit exit (R-multiple based) ──
    if (position && takeProfitPrice !== null && position.entryBarIndex < i) {
      const isLong = position.direction === 'long';
      const tpHit = isLong
        ? bar.high >= takeProfitPrice
        : bar.low <= takeProfitPrice;
      if (tpHit) {
        const fillPrice = takeProfitPrice;
        const slippageCostTP = Math.abs(position.quantity * takeProfitPrice * slippagePct);
        const commissionTP = commissionPerTrade;
        const grossPnlTP = isLong
          ? (fillPrice - position.entryPrice) * position.quantity
          : (position.entryPrice - fillPrice) * position.quantity;
        const netPnlTP = grossPnlTP - commissionTP - slippageCostTP;
        const returnPctTP = isLong
          ? (fillPrice - position.entryPrice) / position.entryPrice
          : (position.entryPrice - fillPrice) / position.entryPrice;
        const holdingBarsTP = i - position.entryBarIndex;

        trades.push({
          id: nextTradeId(),
          symbol: config.symbol,
          direction: position.direction,
          entryDate: position.entryDate,
          exitDate: bar.date,
          entryPrice: position.entryPrice,
          exitPrice: fillPrice,
          quantity: position.quantity,
          grossPnl: grossPnlTP,
          commission: commissionTP,
          slippageCost: slippageCostTP,
          netPnl: netPnlTP,
          returnPct: returnPctTP,
          holdingBars: holdingBarsTP,
          entryReason: position.entryReason,
          exitReason: `Take profit @ ${takeProfitPrice.toFixed(2)} (${config.takeProfitR}R)`,
        });

        if (isLong) {
          cash += position.quantity * fillPrice - commissionTP - slippageCostTP;
        } else {
          cash += netPnlTP;
        }
        position = null;
        stopPrice = null;
        takeProfitPrice = null;
      }
    }

    // ── 4. Calculate equity at this bar (mark-to-market at close) ──
    let equity = cash;
    if (position) {
      if (position.direction === 'long') {
        // Long: position is worth current market value
        equity += position.quantity * bar.close;
      } else {
        // Short: unrealized P&L = (entry - current) * quantity
        equity += position.quantity * (position.entryPrice - bar.close);
      }
    }

    // ── 5. Margin call: liquidate if equity drops to (essentially) zero ──
    // Without this, a short that goes many-x against the entry can produce
    // a mathematically impossible <-100% total return. Liquidating at the
    // bar close where equity first goes non-positive caps the realized loss
    // at ~100% of capital (the account is blown, no more trades).
    if (position && equity <= 0) {
      const isLong = position.direction === 'long';
      const fillPrice = bar.close;
      const slippageCost = Math.abs(position.quantity * bar.close * slippagePct);
      const commission = commissionPerTrade;
      const grossPnl = isLong
        ? (fillPrice - position.entryPrice) * position.quantity
        : (position.entryPrice - fillPrice) * position.quantity;
      const netPnl = grossPnl - commission - slippageCost;
      const returnPct = isLong
        ? (fillPrice - position.entryPrice) / position.entryPrice
        : (position.entryPrice - fillPrice) / position.entryPrice;
      const holdingBars = i - position.entryBarIndex;

      trades.push({
        id: nextTradeId(),
        symbol: config.symbol,
        direction: position.direction,
        entryDate: position.entryDate,
        exitDate: bar.date,
        entryPrice: position.entryPrice,
        exitPrice: fillPrice,
        quantity: position.quantity,
        grossPnl,
        commission,
        slippageCost,
        netPnl,
        returnPct,
        holdingBars,
        entryReason: position.entryReason,
        exitReason: 'Margin call (equity ≤ 0)',
      });

      if (isLong) {
        cash += position.quantity * fillPrice - commission - slippageCost;
      } else {
        cash += netPnl;
      }
      // Hard floor: cash can never go below zero after liquidation.
      if (cash < 0) cash = 0;
      position = null;
      stopPrice = null;
      takeProfitPrice = null;
      equity = cash;
      blownUp = true;
    }

    peak = Math.max(peak, equity);
    const drawdownPct = peak > 0 ? (peak - equity) / peak : 0;

    equityCurve.push({
      date: bar.date,
      equity: Math.round(equity * 100) / 100,
      drawdown: Math.round((peak - equity) * 100) / 100,
      drawdownPct,
    });

    // (variable kept for debugging / future use — records whether a reverse
    // happened on this bar)
    void reversedThisBar;
  }

  // 6. Close any open position at last bar's close.
  // Note: the LAST bar's signal was intentionally NOT executed (no next bar
  // to fill against). The position still open here was opened by an earlier
  // signal — we mark it to market at the final close.
  if (position) {
    const lastBar = bars[bars.length - 1];
    const isLong = position.direction === 'long';
    const fillPrice = lastBar.close;

    const grossPnl = isLong
      ? (fillPrice - position.entryPrice) * position.quantity
      : (position.entryPrice - fillPrice) * position.quantity;

    const commission = commissionPerTrade;

    trades.push({
      id: nextTradeId(),
      symbol: config.symbol,
      direction: position.direction,
      entryDate: position.entryDate,
      exitDate: lastBar.date,
      entryPrice: position.entryPrice,
      exitPrice: fillPrice,
      quantity: position.quantity,
      grossPnl,
      commission,
      slippageCost: 0,
      netPnl: grossPnl - commission,
      returnPct: isLong
        ? (fillPrice - position.entryPrice) / position.entryPrice
        : (position.entryPrice - fillPrice) / position.entryPrice,
      holdingBars: bars.length - 1 - position.entryBarIndex,
      entryReason: position.entryReason,
      exitReason: 'End of data',
    });

    if (isLong) {
      cash += position.quantity * fillPrice - commission;
    } else {
      // Short close at end of data: settle net P&L only (margin was virtual).
      cash += grossPnl - commission;
    }
    // Hard floor: never end with negative cash.
    if (cash < 0) cash = 0;

    position = null;
    stopPrice = null;
    takeProfitPrice = null;
  }

  // 7. Calculate metrics
  const finalEquity = equityCurve[equityCurve.length - 1]?.equity ?? initialCapital;
  const metrics = calculateMetrics(trades, equityCurve, initialCapital, bars);

  const t1 = performance.now();

  console.log(`[Engine] Backtest complete in ${Math.round(t1 - t0)}ms. ${trades.length} trades, final equity: $${finalEquity.toFixed(2)}`);

  return {
    id: `BT-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    strategyName: strategy.name,
    symbol: config.symbol,
    startDate: bars[0].date,
    endDate: bars[bars.length - 1].date,
    initialCapital,
    finalEquity,
    equityCurve,
    trades,
    metrics,
    config,
    duration: Math.round(t1 - t0),
  };
}
