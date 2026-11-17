'use client';

import { useAppStore } from '@/lib/store';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  BarChart3,
} from 'lucide-react';
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RTooltip,
  ResponsiveContainer,
} from 'recharts';
import { formatNumber, formatPercent, formatCurrency, cn, isValidNumber } from '@/lib/utils';

// ── SAFE METRICS ACCESSOR — Never crashes on null/undefined ──

/**
 * Safely extract a metric value, returning fallback if invalid
 */
function safeMetric<T extends number | string>(
  value: T | null | undefined, 
  fallback: T
): T {
  if (value === null || value === undefined) return fallback;
  return value;
}

export function ResultsDashboard() {
  const { backtestResult } = useAppStore();

  if (!backtestResult) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="text-center space-y-3">
          <BarChart3 className="w-16 h-16 text-rule mx-auto" />
          <p className="pepy-subtitle">No backtest results yet</p>
          <p className="pepy-body-serif">
            Configure a strategy above and click &quot;Run Backtest&quot;
          </p>
        </div>
      </div>
    );
  }

  // Safe destructuring with defaults
  const metrics = backtestResult.metrics as import("@/lib/backtest/types").BacktestMetrics;
  const equityCurve = backtestResult.equityCurve || [];
  const trades = backtestResult.trades || [];
  const finalEquity = backtestResult.finalEquity ?? 100000;
  const initialCapital = backtestResult.initialCapital ?? 100000;

  // 🛡️ Ensure metrics exists and has defaults for all fields
  const m = {
    totalReturn: safeMetric(metrics.totalReturn, 0),
    sharpeRatio: safeMetric(metrics.sharpeRatio, 0),
    maxDrawdown: safeMetric(metrics.maxDrawdown, 0),
    winRate: safeMetric(metrics.winRate, 0),
    profitFactor: safeMetric(metrics.profitFactor, 0),
    totalTrades: safeMetric(metrics.totalTrades, 0),
    annualizedReturn: safeMetric(metrics.annualizedReturn, 0),
    buyAndHoldReturn: safeMetric(metrics.buyAndHoldReturn, 0),
    alpha: safeMetric(metrics.alpha, 0),
    sortinoRatio: safeMetric(metrics.sortinoRatio, 0),
    calmarRatio: safeMetric(metrics.calmarRatio, 0),
    annualizedVolatility: safeMetric(metrics.annualizedVolatility, 0),
    downsideDeviation: safeMetric(metrics.downsideDeviation, 0),
    avgTrade: safeMetric(metrics.avgTrade, 0),
    avgWin: safeMetric(metrics.avgWin, 0),
    avgLoss: safeMetric(metrics.avgLoss, 0),
    winLossRatio: safeMetric(metrics.winLossRatio, 0),
    recoveryFactor: safeMetric(metrics.recoveryFactor, 0),
    expectancy: safeMetric(metrics.expectancy, 0),
    maxConsecutiveWins: safeMetric(metrics.maxConsecutiveWins, 0),
    maxConsecutiveLosses: safeMetric(metrics.maxConsecutiveLosses, 0),
    longWinRate: safeMetric(metrics.longWinRate, 0),
    shortWinRate: safeMetric(metrics.shortWinRate, 0),
    totalCommission: safeMetric(metrics.totalCommission, 0),
    totalSlippage: safeMetric(metrics.totalSlippage, 0),
    maxDrawdownDuration: safeMetric(metrics.maxDrawdownDuration, 0),
    longTrades: safeMetric(metrics.longTrades, 0),
    shortTrades: safeMetric(metrics.shortTrades, 0),
  } as import("@/lib/backtest/types").BacktestMetrics;

  // ── PEPY-style hero stats — simple label/value pairs, no cards ──
  const heroStats = [
    {
      label: 'Total Return',
      value: formatPercent(m.totalReturn),
      isPositive: m.totalReturn >= 0,
      isMonetary: false,
    },
    {
      label: 'Sharpe Ratio',
      value: formatNumber(m.sharpeRatio),
      isPositive: m.sharpeRatio >= 1,
      isNeutral: m.sharpeRatio >= 0.5 && m.sharpeRatio < 1,
      isMonetary: false,
    },
    {
      label: 'Max Drawdown',
      value: formatPercent(m.maxDrawdown),
      isPositive: false,
      isMonetary: false,
    },
    {
      label: 'Win Rate',
      value: formatPercent(m.winRate),
      isPositive: m.winRate >= 0.5,
      isMonetary: false,
    },
    {
      label: 'Profit Factor',
      value: isValidNumber(m.profitFactor) && isFinite(m.profitFactor) 
        ? formatNumber(m.profitFactor) 
        : '∞',
      isPositive: m.profitFactor >= 1.5,
      isNeutral: m.profitFactor >= 1 && m.profitFactor < 1.5,
      isMonetary: false,
    },
    {
      label: 'Total Trades',
      value: String(Math.round(m.totalTrades)),
      isPositive: true,
      isInfo: true,
      isMonetary: false,
    },
  ];

  // 🛡️ Safe equity curve processing
  const safeEquityCurve = Array.isArray(equityCurve) ? equityCurve : [];
  const sampledEquity = safeEquityCurve.length > 500
    ? safeEquityCurve.filter((_, i) => i % Math.ceil(safeEquityCurve.length / 500) === 0)
    : safeEquityCurve;

  const equityData = sampledEquity.map((p) => ({
    date: p?.date ?? '—',
    equity: p?.equity != null ? Math.round(p.equity * 100) / 100 : 0,
    drawdown: p?.drawdownPct != null ? Math.round(Math.abs(p.drawdownPct) * 10000) / 100 : 0,
  }));

  // 🛡️ Metrics grid with all values safely accessed
  const metricsGrid = [
    { label: 'Annualized Return', value: formatPercent(m.annualizedReturn) },
    { label: 'Buy & Hold Return', value: formatPercent(m.buyAndHoldReturn) },
    { label: 'Alpha', value: formatPercent(m.alpha) },
    { label: 'Sortino Ratio', value: formatNumber(m.sortinoRatio) },
    { label: 'Calmar Ratio', value: formatNumber(m.calmarRatio) },
    { label: 'Annualized Volatility', value: formatPercent(m.annualizedVolatility) },
    { label: 'Downside Deviation', value: formatPercent(m.downsideDeviation) },
    { label: 'Avg Trade', value: formatCurrency(m.avgTrade) },
    { label: 'Avg Win', value: formatCurrency(m.avgWin) },
    { label: 'Avg Loss', value: formatCurrency(m.avgLoss) },
    { label: 'Win/Loss Ratio', value: isValidNumber(m.winLossRatio) && isFinite(m.winLossRatio) ? formatNumber(m.winLossRatio) : '∞' },
    { label: 'Recovery Factor', value: formatNumber(m.recoveryFactor) },
    { label: 'Expectancy', value: formatCurrency(m.expectancy) },
    { label: 'Max Consec. Wins', value: String(Math.round(m.maxConsecutiveWins)) },
    { label: 'Max Consec. Losses', value: String(Math.round(m.maxConsecutiveLosses)) },
    { label: 'Long Win Rate', value: formatPercent(m.longWinRate) },
    { label: 'Short Win Rate', value: formatPercent(m.shortWinRate) },
    { label: 'Total Commission', value: formatCurrency(m.totalCommission) },
    { label: 'Total Slippage', value: formatCurrency(m.totalSlippage) },
    { label: 'Max Drawdown Duration', value: `${Math.round(m.maxDrawdownDuration)} bars` },
  ];

  // 🛡️ Safe trade count
  const safeTrades = Array.isArray(trades) ? trades : [];
  const tradeCount = safeTrades.length;

  // 🛡️ Determine profitability status safely
  const isProfitable = m.totalReturn >= 0;

  return (
    <div className="space-y-0">
      {/* ── Section Header — PEPY serif heading ── */}
      <section id="downloads" className="pt-2">
        <header className="pb-4 border-b border-rule flex items-end justify-between gap-6 flex-wrap">
          <div>
            <h2 className="pepy-heading-lg m-0">Results</h2>
            <p className="pepy-subtitle m-0 mt-2">
              {Math.round(m.totalTrades)} trades, {safeEquityCurve.length} bars.
            </p>
          </div>
          <div className="flex items-center gap-3">
            {isProfitable ? (
              <span className="pepy-tag-green">
                <span className="inline-block h-2 w-2" style={{ background: '#1f5b40' }} />
                Profitable
              </span>
            ) : (
              <span className="pepy-tag-red">
                <span className="inline-block h-2 w-2 bg-loss" />
                Loss
              </span>
            )}
          </div>
        </header>

        {/* ── Hero Stats — PEPY-style mono label/value grid ── */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-x-8 gap-y-5 pt-6 pb-4 border-b border-rule">
          {heroStats.map((stat) => (
            <div key={stat.label} className="flex flex-col gap-1.5">
              <span className="pepy-label">{stat.label}</span>
              <span
                className={cn(
                  'pepy-value',
                  stat.isInfo
                    ? 'text-chart-2'
                    : stat.isPositive
                      ? 'profit-text'
                      : stat.isNeutral
                        ? 'text-chart-3'
                        : 'loss-text'
                )}
              >
                {stat.value}
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* ── Equity Curve — PEPY flat chart ── */}
      <section className="pt-6 pb-4 border-b border-rule">
        <header className="pb-4 flex items-baseline justify-between gap-4 flex-wrap">
          <div>
            <h3 className="pepy-heading-md m-0">Equity Curve</h3>
            <p className="pepy-body-serif m-0 mt-1">Portfolio value over time.</p>
          </div>
          <div className="flex items-center gap-2.5">
            <span className="pepy-label mr-1">Versions</span>
            <span className="pepy-tag">
              <span className="inline-block h-2 w-2" style={{ background: '#1f5b40' }} />
              Equity
            </span>
          </div>
        </header>
        <ResponsiveContainer width="100%" height={300}>
          <AreaChart data={equityData}>
            <defs>
              <linearGradient id="equityGradient" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="var(--stem)" stopOpacity={0.15} />
                <stop offset="95%" stopColor="var(--stem)" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--rule)" opacity={0.5} />
            <XAxis
              dataKey="date"
              tick={{ fontSize: 10, fill: 'var(--muted-fg)', fontFamily: 'var(--font-geist-mono)' }}
              tickFormatter={(v) => String(v).slice(0, 7)}
              interval="preserveStartEnd"
            />
            <YAxis
              tick={{ fontSize: 10, fill: 'var(--muted-fg)', fontFamily: 'var(--font-geist-mono)' }}
              tickFormatter={(v) => `$${(Number(v) / 1000).toFixed(0)}k`}
              domain={['auto', 'auto']}
            />
            <RTooltip
              contentStyle={{
                backgroundColor: 'var(--card)',
                border: '1px solid var(--rule)',
                borderRadius: '0px',
                fontSize: '12px',
                fontFamily: 'var(--font-geist-mono)',
                color: 'var(--ink)',
              }}
              formatter={(value: unknown) => [formatCurrency(Number(value)), 'Equity']}
              labelFormatter={(label) => `Date: ${label}`}
            />
            <Area
              type="monotone"
              dataKey="equity"
              stroke="var(--stem-dark)"
              strokeWidth={2}
              fill="url(#equityGradient)"
            />
          </AreaChart>
        </ResponsiveContainer>
      </section>

      {/* ── Drawdown Chart ── */}
      <section className="pt-6 pb-4 border-b border-rule">
        <header className="pb-4">
          <h3 className="pepy-heading-md m-0">Drawdown</h3>
          <p className="pepy-body-serif m-0 mt-1">Peak-to-trough decline over time.</p>
        </header>
        <ResponsiveContainer width="100%" height={200}>
          <AreaChart data={equityData}>
            <defs>
              <linearGradient id="ddGradient" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="var(--loss)" stopOpacity={0.15} />
                <stop offset="95%" stopColor="var(--loss)" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--rule)" opacity={0.5} />
            <XAxis
              dataKey="date"
              tick={{ fontSize: 10, fill: 'var(--muted-fg)', fontFamily: 'var(--font-geist-mono)' }}
              tickFormatter={(v) => String(v).slice(0, 7)}
              interval="preserveStartEnd"
            />
            <YAxis
              tick={{ fontSize: 10, fill: 'var(--muted-fg)', fontFamily: 'var(--font-geist-mono)' }}
              tickFormatter={(v) => `${Number(v).toFixed(1)}%`}
            />
            <RTooltip
              contentStyle={{
                backgroundColor: 'var(--card)',
                border: '1px solid var(--rule)',
                borderRadius: '0px',
                fontSize: '12px',
                fontFamily: 'var(--font-geist-mono)',
                color: 'var(--ink)',
              }}
              formatter={(value: unknown) => [`${Number(value).toFixed(2)}%`, 'Drawdown']}
              labelFormatter={(label) => `Date: ${label}`}
            />
            <Area
              type="monotone"
              dataKey="drawdown"
              stroke="var(--loss)"
              strokeWidth={1.5}
              fill="url(#ddGradient)"
            />
          </AreaChart>
        </ResponsiveContainer>
      </section>

      {/* ── Performance Metrics Grid — PEPY label/value pairs ── */}
      <section className="pt-6 pb-4 border-b border-rule">
        <header className="pb-4">
          <h3 className="pepy-heading-md m-0">Performance Metrics</h3>
        </header>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-10 gap-y-4">
          {metricsGrid.map((metric) => (
            <div key={metric.label} className="flex flex-col gap-1">
              <span className="pepy-label">{metric.label}</span>
              <span className="pepy-value">{metric.value}</span>
            </div>
          ))}
        </div>
      </section>

      {/* ── Trade Log ── */}
      <section className="pt-6 pb-4">
        <header className="pb-4 flex items-baseline justify-between gap-4 flex-wrap">
          <div>
            <h3 className="pepy-heading-md m-0">Trade Log</h3>
            <p className="pepy-body-serif m-0 mt-1">Individual trade details.</p>
          </div>
          <span className="pepy-tag-blue">
            {tradeCount} trades
          </span>
        </header>
        <ScrollArea className="max-h-96">
          <Table>
            <TableHeader>
              <TableRow className="border-rule hover:bg-transparent">
                <TableHead className="pepy-label">Entry Date</TableHead>
                <TableHead className="pepy-label">Exit Date</TableHead>
                <TableHead className="pepy-label">Direction</TableHead>
                <TableHead className="pepy-label text-right">Entry</TableHead>
                <TableHead className="pepy-label text-right">Exit</TableHead>
                <TableHead className="pepy-label text-right">P&L</TableHead>
                <TableHead className="pepy-label text-right">Return%</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {safeTrades.map((trade, idx) => {
                // 🛡️ Safe access to trade properties
                const entryPrice = trade?.entryPrice ?? 0;
                const exitPrice = trade?.exitPrice ?? 0;
                const netPnl = trade?.netPnl ?? 0;
                const returnPct = trade?.returnPct ?? 0;
                const direction = trade?.direction ?? 'long';
                
                return (
                  <TableRow key={`trade-${idx}`} className="border-rule/50">
                    <TableCell className="pepy-code text-xs">
                      {trade?.entryDate ?? '—'}
                    </TableCell>
                    <TableCell className="pepy-code text-xs">
                      {trade?.exitDate ?? '—'}
                    </TableCell>
                    <TableCell>
                      <span className={direction === 'long' ? 'pepy-tag-green' : 'pepy-tag-red'}>
                        {direction.toUpperCase()}
                      </span>
                    </TableCell>
                    <TableCell className="pepy-code text-xs text-right">
                      {formatCurrency(entryPrice)}
                    </TableCell>
                    <TableCell className="pepy-code text-xs text-right">
                      {formatCurrency(exitPrice)}
                    </TableCell>
                    <TableCell
                      className={cn(
                        'pepy-code text-xs text-right font-medium',
                        netPnl >= 0 ? 'profit-text' : 'loss-text'
                      )}
                    >
                      {formatCurrency(netPnl)}
                    </TableCell>
                    <TableCell
                      className={cn(
                        'pepy-code text-xs text-right font-medium',
                        returnPct >= 0 ? 'profit-text' : 'loss-text'
                      )}
                    >
                      {formatPercent(returnPct)}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </ScrollArea>
      </section>
    </div>
  );
}
