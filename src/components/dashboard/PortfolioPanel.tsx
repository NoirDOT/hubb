'use client';

import { useAppStore } from '@/lib/store';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  LineChart,
  Line,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RTooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts';
import {
  Loader2,
  Briefcase,
  Plus,
  Trash2,
  Play,
  Grid3x3,
} from 'lucide-react';
import { formatNumber, formatPercent, formatCurrency, cn } from '@/lib/utils';
import { useState, useMemo } from 'react';

interface PortfolioSymbol {
  symbol: string;
  weight: number;
}

const AVAILABLE_SYMBOLS = ['SPY', 'QQQ', 'AAPL', 'MSFT', 'GOOGL', 'AMZN', 'TSLA', 'NVDA', 'META', 'IWM'];

// Mock correlation data
const MOCK_CORRELATION: Record<string, Record<string, number>> = {
  SPY: { SPY: 1.00, QQQ: 0.95, AAPL: 0.82, MSFT: 0.85, IWM: 0.88 },
  QQQ: { SPY: 0.95, QQQ: 1.00, AAPL: 0.88, MSFT: 0.91, IWM: 0.75 },
  AAPL: { SPY: 0.82, QQQ: 0.88, AAPL: 1.00, MSFT: 0.72, IWM: 0.55 },
  MSFT: { SPY: 0.85, QQQ: 0.91, MSFT: 1.00, AAPL: 0.72, IWM: 0.60 },
  IWM: { SPY: 0.88, QQQ: 0.75, AAPL: 0.55, MSFT: 0.60, IWM: 1.00 },
};

const CHART_COLORS = ['var(--stem)', '#f97316', '#a855f7', 'var(--profit)', 'var(--loss)'];

export function PortfolioPanel() {
  // Portfolio backtest runs independently via /api/portfolio-backtest
  const [portfolioSymbols, setPortfolioSymbols] = useState<PortfolioSymbol[]>([
    { symbol: 'SPY', weight: 40 },
    { symbol: 'QQQ', weight: 30 },
    { symbol: 'IWM', weight: 30 },
  ]);
  const [addSymbol, setAddSymbol] = useState('');
  const [isRunning, setIsRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [portfolioResult, setPortfolioResult] = useState<{
    equityCurve: { date: string; portfolio: number; [key: string]: number | string }[];
    metrics: { totalReturn: number; sharpeRatio: number; maxDrawdown: number; annualizedReturn: number };
  } | null>(null);

  const totalWeight = portfolioSymbols.reduce((sum, s) => sum + s.weight, 0);
  const isWeightValid = Math.abs(totalWeight - 100) < 0.01;

  const handleAddSymbol = () => {
    if (!addSymbol || portfolioSymbols.find((s) => s.symbol === addSymbol)) return;
    setPortfolioSymbols([...portfolioSymbols, { symbol: addSymbol, weight: 0 }]);
    setAddSymbol('');
  };

  const handleRemoveSymbol = (symbol: string) => {
    setPortfolioSymbols(portfolioSymbols.filter((s) => s.symbol !== symbol));
  };

  const handleWeightChange = (symbol: string, weight: number) => {
    setPortfolioSymbols(
      portfolioSymbols.map((s) => (s.symbol === symbol ? { ...s, weight } : s)),
    );
  };

  const handleRunPortfolio = async () => {
    if (!isWeightValid || portfolioSymbols.length === 0) return;
    setIsRunning(true);
    setError(null);

    try {
      const config = useAppStore.getState();
      const res = await fetch('/api/portfolio-backtest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbols: portfolioSymbols,
          strategyId: config.selectedStrategyId,
          startDate: config.startDate,
          endDate: config.endDate,
          initialCapital: config.initialCapital,
          commissionPerTrade: config.commissionPerTrade,
          slippagePct: config.slippagePct,
          params: config.strategyParams,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'Portfolio backtest failed');
      setPortfolioResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Portfolio backtest failed');
      setPortfolioResult(null);
    } finally {
      setIsRunning(false);
    }
  };

  // Correlation matrix
  const correlationSymbols = portfolioSymbols.map((s) => s.symbol);
  const correlationData = useMemo(() => {
    return correlationSymbols.map((sym1) =>
      correlationSymbols.map((sym2) => {
        const row = MOCK_CORRELATION[sym1];
        return row?.[sym2] ?? 0.5;
      })
    );
  }, [correlationSymbols]);

  const getCorrelationTag = (value: number) => {
    if (value >= 0.8) return 'pepy-tag-red';
    if (value >= 0.5) return 'pepy-tag-orange';
    if (value >= 0) return 'pepy-tag-green';
    return 'pepy-tag-blue';
  };

  return (
    <div className="space-y-0">
      {error && (
        <div className="p-3 border border-loss/20 bg-loss/5 text-sm loss-text mb-4">{error}</div>
      )}
      {/* Symbol Weight Configuration */}
      <section className="pt-6 pb-4 border-b border-rule">
        <header className="pb-4 flex items-baseline justify-between gap-4 flex-wrap">
          <h3 className="pepy-heading-md flex items-center gap-2">
            <Briefcase className="w-4 h-4" />
            Portfolio Allocation
          </h3>
        </header>
        <div className="space-y-3">
          {/* Current symbols */}
          <div className="space-y-2">
            {portfolioSymbols.map((ps) => (
              <div key={ps.symbol} className="flex items-center gap-2">
                <span className="pepy-tag w-16 justify-center">
                  {ps.symbol}
                </span>
                <Input
                  type="number"
                  min={0}
                  max={100}
                  value={ps.weight}
                  onChange={(e) => handleWeightChange(ps.symbol, Number(e.target.value))}
                  className="h-8 text-xs font-serif w-20"
                />
                <span className="pepy-label">%</span>
                <div className="flex-1">
                  <div className="h-2 bg-secondary overflow-hidden">
                    <div
                      className="h-full bg-primary transition-all"
                      style={{ width: `${Math.min(100, ps.weight)}%` }}
                    />
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 w-7 p-0 muted-text hover:text-loss pepy-btn-ghost"
                  onClick={() => handleRemoveSymbol(ps.symbol)}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </Button>
              </div>
            ))}
          </div>

          {/* Total weight indicator */}
          <div
            className={cn(
              'flex items-center justify-between p-2 border',
              isWeightValid
                ? 'border-profit/20'
                : 'border-loss/20',
            )}
          >
            <span className="pepy-label">Total Weight</span>
            <span
              className={cn(
                'pepy-value text-sm',
                isWeightValid ? 'profit-text' : 'loss-text',
              )}
            >
              {totalWeight.toFixed(0)}%
            </span>
          </div>

          {/* Add symbol */}
          <div className="flex gap-2">
            <Select value={addSymbol} onValueChange={setAddSymbol}>
              <SelectTrigger className="flex-1 h-8 text-xs">
                <SelectValue placeholder="Add symbol..." />
              </SelectTrigger>
              <SelectContent>
                {AVAILABLE_SYMBOLS.filter(
                  (s) => !portfolioSymbols.find((ps) => ps.symbol === s),
                ).map((s) => (
                  <SelectItem key={s} value={s}>
                    {s}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              size="sm"
              className="h-8 px-3 pepy-btn-outline"
              onClick={handleAddSymbol}
              disabled={!addSymbol}
            >
              <Plus className="w-3.5 h-3.5" />
            </Button>
          </div>

          {/* Run button */}
          <Button
            onClick={handleRunPortfolio}
            disabled={isRunning || !isWeightValid || portfolioSymbols.length === 0}
            className="w-full pepy-btn-primary"
            size="sm"
          >
            {isRunning ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                Running Portfolio Backtest...
              </>
            ) : (
              <>
                <Play className="w-4 h-4 mr-2" />
                Run Portfolio Backtest
              </>
            )}
          </Button>
        </div>
      </section>

      {/* Correlation Matrix */}
      {correlationSymbols.length >= 2 && (
        <section className="pt-6 pb-4 border-b border-rule">
          <header className="pb-4 flex items-baseline justify-between gap-4 flex-wrap">
            <h3 className="pepy-heading-md flex items-center gap-2">
              <Grid3x3 className="w-4 h-4" />
              Correlation Matrix
            </h3>
          </header>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th className="p-1.5 pepy-label" />
                  {correlationSymbols.map((sym) => (
                    <th
                      key={sym}
                      className="p-1.5 pepy-value text-center"
                    >
                      {sym}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {correlationSymbols.map((sym1, i) => (
                  <tr key={sym1}>
                    <td className="p-1.5 pepy-value">
                      {sym1}
                    </td>
                    {correlationSymbols.map((sym2, j) => (
                      <td key={sym2} className="p-1">
                        <span
                          className={cn(
                            'text-[10px] font-serif text-center py-1 px-2 inline-block',
                            getCorrelationTag(correlationData[i][j]),
                          )}
                        >
                          {correlationData[i][j].toFixed(2)}
                        </span>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Portfolio Equity Curve vs Individual */}
      {portfolioResult && (
        <>
          <section className="pt-6 pb-4 border-b border-rule">
            <header className="pb-4">
              <h3 className="pepy-heading-md">
                Portfolio vs Individual Assets
              </h3>
            </header>
            <ResponsiveContainer width="100%" height={300}>
              <LineChart data={portfolioResult.equityCurve}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--rule)" opacity={0.3} />
                <XAxis
                  dataKey="date"
                  tick={{ fontSize: 10, fill: 'var(--muted)' }}
                  tickFormatter={(v) => v.slice(0, 7)}
                  interval="preserveStartEnd"
                />
                <YAxis
                  tick={{ fontSize: 10, fill: 'var(--muted)' }}
                  tickFormatter={(v) => `$${(v / 1000).toFixed(0)}k`}
                />
                <RTooltip
                  contentStyle={{
                    backgroundColor: 'var(--card)',
                    border: '1px solid var(--rule)',
                    borderRadius: '0px',
                    fontSize: '11px',
                    color: 'var(--ink)',
                  }}
                  formatter={(value: number) => [formatCurrency(value, 0)]}
                />
                <Legend
                  wrapperStyle={{ fontSize: '11px' }}
                />
                <Line
                  type="monotone"
                  dataKey="portfolio"
                  stroke="var(--profit)"
                  strokeWidth={2.5}
                  dot={false}
                  name="Portfolio"
                />
                {portfolioSymbols.map((ps, idx) => (
                  <Line
                    key={ps.symbol}
                    type="monotone"
                    dataKey={ps.symbol}
                    stroke={CHART_COLORS[idx % CHART_COLORS.length]}
                    strokeWidth={1}
                    dot={false}
                    strokeDasharray="4 2"
                    name={ps.symbol}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </section>

          {/* Portfolio Metrics */}
          <section className="pt-6 pb-4 border-b border-rule">
            <header className="pb-4">
              <h3 className="pepy-heading-md">
                Portfolio Metrics
              </h3>
            </header>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-10 gap-y-5">
              <div className="flex flex-col gap-1.5">
                <span className="pepy-label">Total Return</span>
                <span
                  className={cn(
                    'pepy-value text-lg',
                    portfolioResult.metrics.totalReturn >= 0 ? 'profit-text' : 'loss-text',
                  )}
                >
                  {formatPercent(portfolioResult.metrics.totalReturn)}
                </span>
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="pepy-label">Sharpe Ratio</span>
                <span
                  className={cn(
                    'pepy-value text-lg',
                    portfolioResult.metrics.sharpeRatio >= 1 ? 'profit-text' : 'text-[#f97316]',
                  )}
                >
                  {formatNumber(portfolioResult.metrics.sharpeRatio)}
                </span>
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="pepy-label">Max Drawdown</span>
                <span className="pepy-value text-lg loss-text">
                  {formatPercent(portfolioResult.metrics.maxDrawdown)}
                </span>
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="pepy-label">Annualized Return</span>
                <span
                  className={cn(
                    'pepy-value text-lg',
                    portfolioResult.metrics.annualizedReturn >= 0 ? 'profit-text' : 'loss-text',
                  )}
                >
                  {formatPercent(portfolioResult.metrics.annualizedReturn)}
                </span>
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
