'use client';

import { useState } from 'react';
import { useAppStore } from '@/lib/store';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { AlertTriangle, Shield, Eye, Zap } from 'lucide-react';

export function AnomalyPanel() {
  const {
    selectedStrategyId,
    selectedSymbol,
  } = useAppStore();

  const [error, setError] = useState<string | null>(null);
  const [anomalies, setAnomalies] = useState<any[]>([]);
  const [isDetecting, setIsDetecting] = useState(false);
  const [summary, setSummary] = useState<string>('');

  const detectAnomalies = async () => {
    if (!selectedStrategyId) { setError('Select a strategy first'); return; }
    setIsDetecting(true);
    setError(null);
    try {
      const res = await fetch('/api/anomaly/detect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          config: { strategy_id: selectedStrategyId, symbol: selectedSymbol },
        }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || 'Detection failed');
      const data = await res.json();
      setAnomalies(data.anomalies || []);
      setSummary(data.summary || '');
    } catch (err: unknown) {
      // BATCH-QFORGE: narrow unknown → Error before reading .message.
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsDetecting(false);
    }
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="pepy-heading flex items-center gap-2">
            <Eye className="h-5 w-5 text-stem" />
            Anomaly Detection
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {error && <div className="p-3 border border-loss/20 bg-loss/5 text-sm loss-text mb-4">{error}</div>}
          <p className="pepy-body text-sm">
            Detect behavioral drift in strategy performance. Monitors trade frequency spikes, P&L distribution shifts, drawdown anomalies, and win rate deviations using Z-score based statistical analysis.
          </p>

          <Button onClick={detectAnomalies} disabled={isDetecting || !selectedStrategyId} className="bg-stem hover:bg-stem/90">
            {isDetecting ? <><Zap className="h-4 w-4 animate-pulse mr-2" />Scanning...</> : <><Eye className="h-4 w-4 mr-2" />Detect Anomalies</>}
          </Button>

          {summary && <p className="pepy-label text-xs mt-2">{summary}</p>}
        </CardContent>
      </Card>

      {anomalies.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="pepy-heading flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-amber-500" />
              Detected Anomalies ({anomalies.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {anomalies.map((a: any, idx: number) => (
              <div key={idx} className={`p-3 border ${a.severity === 'critical' ? 'border-loss bg-loss/5' : 'border-amber-500/30 bg-amber-500/5'}`}>
                <div className="flex items-center gap-2 mb-1">
                  <AlertTriangle className={`h-4 w-4 ${a.severity === 'critical' ? 'text-loss' : 'text-amber-500'}`} />
                  <span className="font-serif font-semibold text-sm">{a.label}</span>
                  <Badge variant={a.severity === 'critical' ? 'destructive' : 'outline'} className="text-[10px] ml-auto">
                    {a.severity}
                  </Badge>
                </div>
                <p className="pepy-body text-xs">{a.message}</p>
                {a.z_score !== undefined && (
                  <div className="mt-2 grid grid-cols-3 gap-3">
                    {a.z_score !== undefined && (
                      <div><span className="pepy-label text-[10px]">Z-Score</span><span className="pepy-value text-xs">{a.z_score}</span></div>
                    )}
                    {a.baseline_avg_pnl !== undefined && (
                      <div><span className="pepy-label text-[10px]">Baseline</span><span className="pepy-value text-xs">${a.baseline_avg_pnl}</span></div>
                    )}
                    {a.recent_avg_pnl !== undefined && (
                      <div><span className="pepy-label text-[10px]">Recent</span><span className="pepy-value text-xs">${a.recent_avg_pnl}</span></div>
                    )}
                    {a.baseline_dd !== undefined && (
                      <div><span className="pepy-label text-[10px]">Baseline Drawdown</span><span className="pepy-value text-xs">{a.baseline_dd}%</span></div>
                    )}
                    {a.recent_dd !== undefined && (
                      <div><span className="pepy-label text-[10px]">Recent Drawdown</span><span className="pepy-value text-xs loss-text">{a.recent_dd}%</span></div>
                    )}
                    {a.baseline_win_rate !== undefined && (
                      <div><span className="pepy-label text-[10px]">Baseline WR</span><span className="pepy-value text-xs">{a.baseline_win_rate}%</span></div>
                    )}
                    {a.recent_win_rate !== undefined && (
                      <div><span className="pepy-label text-[10px]">Recent WR</span><span className="pepy-value text-xs">{a.recent_win_rate}%</span></div>
                    )}
                  </div>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {anomalies.length === 0 && summary && (
        <Card>
          <CardContent className="py-8 text-center">
            <Shield className="h-8 w-8 text-stem mx-auto mb-2" />
            <p className="pepy-body text-sm">No anomalies detected. Strategy behavior is within normal parameters.</p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
