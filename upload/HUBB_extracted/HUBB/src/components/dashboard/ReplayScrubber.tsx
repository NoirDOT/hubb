'use client';

import { useAppStore } from '@/lib/store';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  Play,
  Pause,
  SkipForward,
  SkipBack,
  RotateCcw,
  Gauge,
  Loader2,
} from 'lucide-react';
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  ReferenceLine,
  ResponsiveContainer,
} from 'recharts';
import { formatCurrency, formatNumber, cn } from '@/lib/utils';
import { useToast } from '@/hooks/use-toast';
import { useState, useEffect, useRef, useCallback } from 'react';

const SPEED_OPTIONS = [
  { label: '1×', value: 1 },
  { label: '2×', value: 2 },
  { label: '5×', value: 5 },
  { label: '10×', value: 10 },
];

export function ReplayScrubber() {
  const { replaySteps, replayIndex, isReplaying, setReplayIndex, setIsReplaying, setReplaySteps } = useAppStore();
  const { toast } = useToast();
  const [speed, setSpeed] = useState(1);
  const [isGenerating, setIsGenerating] = useState(false);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const currentStep = replaySteps[replayIndex];
  const totalSteps = replaySteps.length;

  // ── Generate replay steps from the current backtest config ─────────────
  // The replay API runs the same strategy/symbol/date-range as the active
  // backtest and returns bar-by-bar steps (bar, signal, position, equity,
  // indicators) for playback. We require a backtest to have been run first
  // so the user has validated that the config produces results.
  const handleGenerateReplay = useCallback(async () => {
    const store = useAppStore.getState();
    if (!store.backtestResult) {
      toast({
        title: 'No backtest to replay',
        description: 'Run a backtest first, then generate replay steps.',
        variant: 'destructive',
      });
      return;
    }
    if (!store.selectedStrategyId || !store.selectedSymbol) {
      toast({
        title: 'Missing strategy or symbol',
        description: 'Select a strategy and symbol before generating replay.',
        variant: 'destructive',
      });
      return;
    }

    setIsGenerating(true);
    try {
      const res = await fetch('/api/backtest/replay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          strategyId: store.selectedStrategyId,
          symbol: store.selectedSymbol,
          startDate: store.startDate,
          endDate: store.endDate,
          initialCapital: store.initialCapital,
          commissionPerTrade: store.commissionPerTrade,
          slippagePct: store.slippagePct,
          positionSizePct: store.positionSizePct,
          riskPerTradePct: store.riskPerTradePct,
          stopLossPct: store.stopLossPct,
          takeProfitR: store.takeProfitR,
          strategyParams: store.strategyParams,
          timeframe: store.selectedTimeframe,
        }),
      });
      const data = await res.json();
      if (data.error) throw new Error(data.error);

      const steps: any[] = Array.isArray(data) ? data : (Array.isArray(data.steps) ? data.steps : []);
      if (steps.length === 0) {
        throw new Error('No replay steps generated — the strategy produced no signals in this date range.');
      }

      setReplaySteps(steps);
      setReplayIndex(0);
      setIsReplaying(false);
      toast({
        title: 'Replay ready',
        description: `${steps.length} bars loaded — press play to step through.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Replay generation failed';
      toast({
        title: 'Replay generation failed',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setIsGenerating(false);
    }
  }, [setReplaySteps, setReplayIndex, setIsReplaying, toast]);

  const handlePlay = useCallback(() => {
    if (replayIndex >= totalSteps - 1) {
      setReplayIndex(0);
    }
    setIsReplaying(true);
  }, [replayIndex, totalSteps, setReplayIndex, setIsReplaying]);

  const handlePause = useCallback(() => {
    setIsReplaying(false);
  }, [setIsReplaying]);

  const handleStep = useCallback((direction: 1 | -1) => {
    setIsReplaying(false);
    const next = replayIndex + direction;
    if (next >= 0 && next < totalSteps) {
      setReplayIndex(next);
    }
  }, [replayIndex, totalSteps, setReplayIndex, setIsReplaying]);

  const handleReset = useCallback(() => {
    setIsReplaying(false);
    setReplayIndex(0);
  }, [setReplayIndex, setIsReplaying]);

  // Auto-play interval
  useEffect(() => {
    if (isReplaying) {
      intervalRef.current = setInterval(() => {
        const state = useAppStore.getState();
        const nextIdx = state.replayIndex + 1;
        if (nextIdx >= state.replaySteps.length) {
          state.setIsReplaying(false);
          return;
        }
        state.setReplayIndex(nextIdx);
      }, 1000 / speed);
    } else if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }

    return () => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
      }
    };
  }, [isReplaying, speed]);

  // Mini equity chart data
  const miniChartData = replaySteps
    .filter((_, i) => i % Math.max(1, Math.floor(totalSteps / 200)) === 0)
    .map((step, i) => ({
      index: i,
      equity: step.equity,
    }));

  if (replaySteps.length === 0) {
    return (
      <section className="pt-6 pb-4 border-b border-rule space-y-3">
        <div className="text-center space-y-2">
          <Gauge className="w-8 h-8 muted-text/30 mx-auto" />
          <p className="pepy-label">
            No replay data. Run a backtest, then generate replay steps.
          </p>
        </div>
        <Button
          onClick={handleGenerateReplay}
          disabled={isGenerating || !useAppStore.getState().backtestResult}
          className="w-full pepy-btn-primary"
          size="sm"
        >
          {isGenerating ? (
            <>
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              Generating Replay...
            </>
          ) : (
            <>
              <Play className="w-4 h-4 mr-2" />
              Generate Replay Steps
            </>
          )}
        </Button>
      </section>
    );
  }

  return (
    <div className="space-y-0">
      {/* Transport Controls */}
      <section className="pt-6 pb-4 border-b border-rule">
        <header className="pb-4 flex items-baseline justify-between gap-4 flex-wrap">
          <h3 className="pepy-heading-md flex items-center gap-2">
            <Gauge className="w-4 h-4" />
            Backtest Replay
          </h3>
          <Button
            onClick={handleGenerateReplay}
            disabled={isGenerating}
            variant="outline"
            size="sm"
            className="pepy-btn-outline"
          >
            {isGenerating ? (
              <>
                <Loader2 className="w-3 h-3 mr-1.5 animate-spin" />
                Regenerating...
              </>
            ) : (
              <>
                <RotateCcw className="w-3 h-3 mr-1.5" />
                Regenerate
              </>
            )}
          </Button>
        </header>
        <div className="space-y-4">
          {/* Playback buttons */}
          <div className="flex items-center justify-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={handleReset}
              className="h-8 w-8 p-0 pepy-btn-ghost"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => handleStep(-1)}
              disabled={replayIndex <= 0}
              className="h-8 w-8 p-0 pepy-btn-outline"
            >
              <SkipBack className="w-3.5 h-3.5" />
            </Button>
            {isReplaying ? (
              <Button
                variant="default"
                size="sm"
                onClick={handlePause}
                className="h-10 w-10 p-0 pepy-btn-primary"
              >
                <Pause className="w-4 h-4" />
              </Button>
            ) : (
              <Button
                variant="default"
                size="sm"
                onClick={handlePlay}
                disabled={replayIndex >= totalSteps - 1}
                className="h-10 w-10 p-0 pepy-btn-primary"
              >
                <Play className="w-4 h-4" />
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => handleStep(1)}
              disabled={replayIndex >= totalSteps - 1}
              className="h-8 w-8 p-0 pepy-btn-outline"
            >
              <SkipForward className="w-3.5 h-3.5" />
            </Button>
          </div>

          {/* Speed selector */}
          <div className="flex items-center justify-center gap-1">
            <Label className="pepy-label mr-2">Speed</Label>
            {SPEED_OPTIONS.map((opt) => (
              <Button
                key={opt.value}
                variant={speed === opt.value ? 'default' : 'outline'}
                size="sm"
                className={cn(
                  'h-6 px-2 text-[10px] pepy-btn-outline',
                  speed === opt.value && 'pepy-btn-primary',
                )}
                onClick={() => setSpeed(opt.value)}
              >
                {opt.label}
              </Button>
            ))}
          </div>

          {/* Scrubber slider */}
          <div className="space-y-1">
            <input
              type="range"
              min={0}
              max={totalSteps - 1}
              value={replayIndex}
              onChange={(e) => {
                setIsReplaying(false);
                setReplayIndex(Number(e.target.value));
              }}
              className="w-full h-2 bg-secondary appearance-none cursor-pointer accent-primary"
            />
            <div className="flex justify-between pepy-label">
              <span>Bar {replayIndex + 1}</span>
              <span>{totalSteps} bars</span>
            </div>
          </div>
        </div>
      </section>

      {/* Current Bar Display */}
      {currentStep && (
        <section className="pt-6 pb-4 border-b border-rule">
          <div className="flex items-center justify-between mb-2">
            <h3 className="pepy-heading-md">
              Bar {replayIndex + 1}
            </h3>
            <span className="pepy-tag">
              {currentStep.bar?.date}
            </span>
          </div>
          <div>
            {/* OHLCV */}
            <div className="grid grid-cols-5 gap-2 mb-3">
              <div className="flex flex-col gap-1.5 items-center">
                <span className="pepy-label">O</span>
                <span className="pepy-value text-sm">{formatNumber(currentStep.bar?.open ?? 0)}</span>
              </div>
              <div className="flex flex-col gap-1.5 items-center">
                <span className="pepy-label">H</span>
                <span className="pepy-value text-sm">{formatNumber(currentStep.bar?.high ?? 0)}</span>
              </div>
              <div className="flex flex-col gap-1.5 items-center">
                <span className="pepy-label">L</span>
                <span className="pepy-value text-sm">{formatNumber(currentStep.bar?.low ?? 0)}</span>
              </div>
              <div className="flex flex-col gap-1.5 items-center">
                <span className="pepy-label">C</span>
                <span
                  className={cn(
                    'pepy-value text-sm',
                    (currentStep.bar?.close ?? 0) >= (currentStep.bar?.open ?? 0) ? 'profit-text' : 'loss-text',
                  )}
                >
                  {formatNumber(currentStep.bar?.close ?? 0)}
                </span>
              </div>
              <div className="flex flex-col gap-1.5 items-center">
                <span className="pepy-label">V</span>
                <span className="pepy-value text-sm">{formatNumber(currentStep.bar?.volume ?? 0, 0)}</span>
              </div>
            </div>

            {/* Signal + Position */}
            <div className="grid grid-cols-2 gap-2 mb-3">
              <div className="p-2 border border-rule">
                <span className="pepy-label block">Signal</span>
                <span
                  className={cn(
                    'pepy-value',
                    currentStep.signal?.type === 'BUY'
                      ? 'profit-text'
                      : currentStep.signal?.type === 'SELL'
                      ? 'loss-text'
                      : 'muted-text',
                  )}
                >
                  {currentStep.signal?.type || '—'}
                </span>
              </div>
              <div className="p-2 border border-rule">
                <span className="pepy-label block">Position</span>
                <span
                  className={cn(
                    'pepy-value',
                    currentStep.position?.direction === 'long'
                      ? 'profit-text'
                      : currentStep.position?.direction === 'short'
                      ? 'loss-text'
                      : 'muted-text',
                  )}
                >
                  {currentStep.position?.direction || 'Flat'}
                </span>
              </div>
            </div>

            {/* Equity */}
            <div className="p-2 border border-rule mb-3">
              <span className="pepy-label block">Equity</span>
              <span className="pepy-value text-lg">
                {formatCurrency(currentStep.equity)}
              </span>
            </div>

            {/* Indicators */}
            {Object.keys(currentStep.indicators).length > 0 && (
              <div className="space-y-1">
                <span className="pepy-label uppercase">
                  Indicators
                </span>
                <div className="grid grid-cols-2 gap-1">
                  {Object.entries(currentStep.indicators).map(([key, value]) => (
                    <div
                      key={key}
                      className="flex items-center justify-between py-0.5"
                    >
                      <span className="pepy-label">{key}</span>
                      <span className="pepy-value">
                        {typeof value === 'number' ? formatNumber(value) : String(value)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Mini Equity Chart */}
      {miniChartData.length > 1 && (
        <section className="pt-6 pb-4 border-b border-rule">
          <header className="pb-4">
            <h3 className="pepy-heading-md">
              Position in Equity Curve
            </h3>
          </header>
          <ResponsiveContainer width="100%" height={120}>
            <AreaChart data={miniChartData}>
              <defs>
                <linearGradient id="replayGradient" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="var(--profit)" stopOpacity={0.2} />
                  <stop offset="95%" stopColor="var(--profit)" stopOpacity={0} />
                </linearGradient>
              </defs>
              <YAxis
                tick={{ fontSize: 9, fill: 'var(--muted)' }}
                tickFormatter={(v) => `$${(v / 1000).toFixed(0)}k`}
                width={50}
              />
              <Area
                type="monotone"
                dataKey="equity"
                stroke="var(--profit)"
                strokeWidth={1.5}
                fill="url(#replayGradient)"
              />
              {currentStep && (
                <ReferenceLine
                  y={currentStep.equity}
                  stroke="#f97316"
                  strokeDasharray="3 3"
                  strokeWidth={1}
                />
              )}
            </AreaChart>
          </ResponsiveContainer>
        </section>
      )}
    </div>
  );
}
