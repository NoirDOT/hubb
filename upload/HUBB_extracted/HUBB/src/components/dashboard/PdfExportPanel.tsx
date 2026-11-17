'use client';

import { useState } from 'react';
import { useAppStore } from '@/lib/store';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Download, Loader2 } from 'lucide-react';

export function PdfExportPanel() {
  const {
    selectedStrategyId,
    strategies,
    selectedSymbol,
    backtestResult,
  } = useAppStore();

  const [error, setError] = useState<string | null>(null);

  const [isGenerating, setIsGenerating] = useState(false);

  const generatePDF = async () => {
    if (!backtestResult) {
      setError('Run a backtest first before exporting a report');
      return;
    }
    setIsGenerating(true);
    setError(null);
    try {
      const strategy = strategies.find(s => s.id === selectedStrategyId);
      const m = backtestResult.metrics;
      const trades = backtestResult.trades || [];
      const equityCurve = backtestResult.equityCurve || [];

      // Call the API route which generates a downloadable PDF report
      const res = await fetch('/api/report/pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          strategyName: strategy?.name || selectedStrategyId,
          symbol: selectedSymbol,
          metrics: {
            totalReturn: m.totalReturn,
            sharpeRatio: m.sharpeRatio,
            maxDrawdown: m.maxDrawdown,
            winRate: m.winRate,
            profitFactor: m.profitFactor,
            totalTrades: m.totalTrades ?? trades.length,
            avgPnl: m.avgTrade ?? (trades.length > 0 ? trades.reduce((s: number, t: any) => s + (t.pnl ?? 0), 0) / trades.length : 0),
            finalEquity: backtestResult.finalEquity ?? equityCurve[equityCurve.length - 1]?.equity,
          },
          trades: trades.slice(-30),
          equityCurve,
        }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || 'Report generation failed');
      }

      // Download the PDF report as a blob
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `backtest-report-${(strategy?.name || selectedStrategyId || "report").replace(/\s+/g, '-')}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Report generation failed');
    } finally {
      setIsGenerating(false);
    }
  };

  const hasResult = !!backtestResult;

  return (
    <div className="space-y-6">
      {error && (
        <div className="p-3 border border-loss/20 bg-loss/5 text-sm loss-text">{error}</div>
      )}
      <Card>
        <CardHeader>
          <CardTitle className="pepy-heading flex items-center gap-2">
            <Download className="h-5 w-5 text-stem" />
            PDF Report Export
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="pepy-body text-sm">
            Generate a branded one-pager PDF report with equity curve, performance statistics, trade analysis, and attribution breakdown. Perfect for sharing with LPs, risk committees, or your own records.
          </p>

          {/* Report preview */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <span className="pepy-label">Strategy</span>
              <span className="pepy-value text-sm">{strategies.find(s => s.id === selectedStrategyId)?.name || 'None'}</span>
            </div>
            <div>
              <span className="pepy-label">Symbol</span>
              <span className="pepy-value text-sm">{selectedSymbol}</span>
            </div>
            <div>
              <span className="pepy-label">Return</span>
              <span className={`pepy-value text-sm ${hasResult && backtestResult.metrics.totalReturn > 0 ? 'profit-text' : 'loss-text'}`}>
                {hasResult ? `${(backtestResult.metrics.totalReturn * 100).toFixed(1)}%` : '—'}
              </span>
            </div>
            <div>
              <span className="pepy-label">Sharpe</span>
              <span className="pepy-value text-sm">
                {hasResult ? (backtestResult.metrics.sharpeRatio ?? 0).toFixed(2) : '—'}
              </span>
            </div>
          </div>

          {/* Report sections */}
          <div>
            <span className="pepy-label">Report Sections</span>
            <div className="flex flex-wrap gap-2 mt-1">
              {['Strategy Overview', 'Performance Metrics', 'Trade Statistics', 'Performance Attribution', 'Validation Gauntlet'].map(section => (
                <Badge key={section} variant="outline" className="text-[10px]">{section}</Badge>
              ))}
            </div>
          </div>

          <div className="flex gap-2">
            <Button
              onClick={generatePDF}
              disabled={isGenerating || !hasResult}
              className="flex-1 bg-stem hover:bg-stem/90"
            >
              {isGenerating ? (
                <><Loader2 className="h-4 w-4 animate-spin mr-2" />Generating...</>
              ) : (
                <><Download className="h-4 w-4 mr-2" />Download PDF Report</>
              )}
            </Button>
          </div>

          {!hasResult && (
            <div className="p-4 border border-amber-500/30 bg-amber-500/5 rounded text-center">
              <p className="font-serif font-semibold text-sm mb-1">Backtest Required</p>
              <p className="pepy-body text-xs mb-3">
                Run a backtest first to generate a PDF report with performance metrics and trade analysis.
              </p>
              <Button
                onClick={() => useAppStore.getState().setActiveTab('backtest')}
                variant="outline"
                size="sm"
                className="border-stem text-stem hover:bg-stem/10"
              >
                Go to Backtest Tab
              </Button>
            </div>
          )}

          {hasResult && (
            <p className="text-xs text-muted-fg font-serif italic">Downloads a PDF report with performance metrics, trade log, and equity curve data.</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
