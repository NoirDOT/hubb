'use client';

import { cn } from '@/lib/utils';
import { ALPHA_DIMENSIONS } from '@/data/alpha-dimensions';
import { STATUS_CONFIG } from '@/types/alpha-universe';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { AlertTriangle, TrendingUp, Trophy, Flame, Brain } from 'lucide-react';

export function IntelligenceView() {
  const ad = ALPHA_DIMENSIONS.filter(d => d.status === 'connected' || d.status === 'partial').sort((a, b) => (b.avgSharpe ?? 0) - (a.avgSharpe ?? 0));
  const all = ALPHA_DIMENSIONS.filter(d => d.status !== 'planned' && d.status !== 'coming-soon');
  const th = all.reduce((s, d) => s + d.hypothesesTested, 0);
  const te = all.reduce((s, d) => s + d.edgeFound, 0);
  const hr = th > 0 ? ((te / th) * 100).toFixed(1) : '0';
  const sat = ad.filter(d => d.hypothesesTested > 20 && d.hitRate !== null && d.hitRate < 10).sort((a, b) => a.hitRate! - b.hitRate!);
  const top = ad.filter(d => d.avgSharpe !== null && d.avgSharpe >= 1.0);
  return (
    <div className="overflow-y-auto h-full">
      <div className="sticky top-0 z-10 bg-background/95 backdrop-blur-sm border-b border-border px-5 py-4">
        <div className="flex items-start gap-3">
          <div className="h-8 w-8 rounded-lg bg-purple-500/15 flex items-center justify-center shrink-0 mt-0.5"><Brain className="h-4 w-4 text-purple-600 dark:text-purple-400" /></div>
          <div><h2 className="text-sm font-semibold">Dimension Contribution Analysis</h2><p className="text-xs text-muted-foreground mt-0.5">Which dimensions produce edge — and which are saturated.</p></div>
        </div>
        <div className="flex items-center gap-4 mt-3 text-xs text-muted-foreground">
          <span><span className="text-foreground font-semibold text-sm">{th}</span> hypotheses</span>
          <span><span className="text-foreground font-semibold text-sm">{te}</span> edges</span>
          <span><span className="text-foreground font-semibold text-sm">{hr}%</span> hit rate</span>
        </div>
      </div>
      <div className="p-5 space-y-6">
        {sat.length > 0 && top.length > 0 && (
          <div className="rounded-lg border border-purple-200 dark:border-purple-800/50 bg-purple-50 dark:bg-purple-950/30 p-4">
            <div className="flex items-center gap-2 mb-2"><Flame className="h-4 w-4 text-purple-600 dark:text-purple-400" /><span className="text-sm font-semibold text-purple-800 dark:text-purple-300">Key Finding</span></div>
            <p className="text-xs text-purple-700 dark:text-purple-400 leading-relaxed"><strong>{sat[0].name}</strong> is saturated ({sat[0].hypothesesTested} hypotheses, {sat[0].hitRate}% hit rate). <strong>{top[0].name}</strong>{top[1] ? ` and <strong>${top[1].name}</strong>` : ''} show {top[0].avgSharpe!.toFixed(1)}x the Sharpe with fewer tests.</p>
          </div>
        )}
        {top.length > 0 && (
          <section>
            <div className="flex items-center gap-2 mb-3"><Trophy className="h-4 w-4 text-amber-500" /><h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Top Performers (Sharpe ≥ 1.0)</h3></div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {top.map(d => (<div key={d.id} className="rounded-lg border border-emerald-200 dark:border-emerald-800/50 bg-emerald-50/50 dark:bg-emerald-950/20 p-3"><div className="flex items-center justify-between"><span className="text-sm font-semibold">{d.name}</span><span className="text-lg font-bold text-emerald-600 dark:text-emerald-400">{d.avgSharpe!.toFixed(2)}</span></div><div className="flex items-center gap-3 mt-1 text-[11px] text-muted-foreground"><span>{d.signalCount} signals</span><span>{d.hitRate}% hit rate</span></div></div>))}
            </div>
          </section>
        )}
        <section>
          <div className="flex items-center gap-2 mb-3"><AlertTriangle className="h-4 w-4 text-amber-500" /><h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Saturation Heatmap</h3></div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-1.5">
            {ad.map(d => (<div key={d.id} className={cn('rounded-md p-2.5 text-center border', d.hypothesesTested > 30 ? 'bg-red-500/10 border-red-500/30 dark:border-red-800/40' : d.hypothesesTested > 15 ? 'bg-amber-500/10 border-amber-500/30 dark:border-amber-800/40' : 'bg-emerald-500/10 border-emerald-500/30 dark:border-emerald-800/40')}><div className="text-xs font-medium truncate">{d.name}</div><div className="text-[10px] text-muted-foreground mt-0.5">{d.hypothesesTested} tests</div><Badge variant="outline" className={cn('text-[9px] mt-1', d.hypothesesTested > 30 ? 'text-red-600 dark:text-red-400 border-red-300 dark:border-red-700' : d.hypothesesTested > 15 ? 'text-amber-600 dark:text-amber-400 border-amber-300 dark:border-amber-700' : 'text-emerald-600 dark:text-emerald-400 border-emerald-300 dark:border-emerald-700')}>{d.hypothesesTested > 30 ? 'high' : d.hypothesesTested > 15 ? 'medium' : 'low'}</Badge></div>))}
          </div>
        </section>
        <section>
          <div className="flex items-center gap-2 mb-3"><TrendingUp className="h-4 w-4 text-blue-500" /><h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Full Ranking</h3></div>
          <div className="rounded-lg border border-border overflow-hidden">
            <Table><TableHeader><TableRow className="bg-muted/50"><TableHead className="text-xs font-semibold h-9">Dimension</TableHead><TableHead className="text-xs font-semibold h-9 text-center">Hypotheses</TableHead><TableHead className="text-xs font-semibold h-9 text-center">Edges</TableHead><TableHead className="text-xs font-semibold h-9 text-center">Hit Rate</TableHead><TableHead className="text-xs font-semibold h-9 text-center">Sharpe</TableHead><TableHead className="text-xs font-semibold h-9 text-center">Signals</TableHead><TableHead className="text-xs font-semibold h-9 text-center">Marginal</TableHead></TableRow></TableHeader><TableBody>
              {ad.map(d => { const mg = d.hypothesesTested < 15 ? 'High' : d.hitRate !== null && d.hitRate < 10 ? 'Low' : 'Medium'; return (<TableRow key={d.id}><TableCell className="py-2.5"><span className="text-sm font-medium">{d.name}</span></TableCell><TableCell className="text-center text-xs font-serif py-2.5">{d.hypothesesTested}</TableCell><TableCell className="text-center text-xs font-serif py-2.5 font-medium">{d.edgeFound}</TableCell><TableCell className="text-center text-xs font-serif py-2.5"><span className={cn(d.hitRate !== null && d.hitRate >= 20 && 'text-emerald-600 dark:text-emerald-400 font-medium', d.hitRate !== null && d.hitRate < 10 && 'text-red-500')}>{d.hitRate !== null ? `${d.hitRate}%` : '—'}</span></TableCell><TableCell className="text-center text-xs font-serif py-2.5"><span className={cn('font-semibold', d.avgSharpe !== null && d.avgSharpe >= 1.0 && 'text-emerald-600 dark:text-emerald-400', d.avgSharpe !== null && d.avgSharpe < 0.7 && 'text-red-500')}>{d.avgSharpe !== null ? d.avgSharpe.toFixed(2) : '—'}</span></TableCell><TableCell className="text-center text-xs font-serif py-2.5">{d.signalCount}</TableCell><TableCell className="text-center py-2.5"><Badge variant="outline" className={cn('text-[10px]', mg === 'High' ? 'text-emerald-600 dark:text-emerald-400 border-emerald-300 dark:border-emerald-700' : mg === 'Low' ? 'text-red-500 border-red-300 dark:border-red-700' : 'text-amber-600 dark:text-amber-400 border-amber-300 dark:border-amber-700')}>{mg}</Badge></TableCell></TableRow>); })}
            </TableBody></Table>
          </div>
        </section>
        <section>
          <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3">Unexplored</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {ALPHA_DIMENSIONS.filter(d => d.status === 'planned' || d.status === 'coming-soon').map(d => (<div key={d.id} className="rounded-lg border border-dashed border-border p-3 opacity-60"><div className="flex items-center justify-between"><span className="text-sm font-medium">{d.name}</span><Badge variant="outline" className="text-[9px]">{d.status.replace('-', ' ')}</Badge></div><p className="text-[11px] text-muted-foreground mt-1">{d.featureKeys.length} features · 0 hypotheses</p></div>))}
          </div>
        </section>
      </div>
    </div>
  );
}

