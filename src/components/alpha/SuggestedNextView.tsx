'use client';

import { cn } from '@/lib/utils';
import { getCategoryCoverage, getSuggestedNext } from '@/data/alpha-dimensions';
import { Badge } from '@/components/ui/badge';
import { STATUS_CONFIG } from '@/types/alpha-universe';
import { AlertTriangle, Lightbulb, BarChart3 } from 'lucide-react';

export function SuggestedNextView() {
  const suggested = getSuggestedNext();
  const coverage = getCategoryCoverage();
  const sorted = [...coverage].sort((a, b) => a.percentage - b.percentage);
  const weakest = sorted[0];
  return (
    <div className="overflow-y-auto h-full">
      <div className="sticky top-0 z-10 bg-background/95 backdrop-blur-sm border-b border-border px-5 py-4">
        <div className="flex items-start gap-3">
          <div className="h-8 w-8 rounded-lg bg-amber-500/15 flex items-center justify-center shrink-0 mt-0.5"><Lightbulb className="h-4 w-4 text-amber-600 dark:text-amber-400" /></div>
          <div><h2 className="text-sm font-semibold">What Data Sets Should You Add Next?</h2><p className="text-xs text-muted-foreground mt-0.5">Ranked by expected alpha contribution based on category gaps and feature density.</p></div>
        </div>
      </div>
      <div className="p-5 space-y-6">
        <section>
          <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3">Category Coverage</h3>
          <div className="space-y-2.5">
            {sorted.map(cat => (
              <div key={cat.category}>
                <div className="flex items-center justify-between text-xs mb-1">
                  <span className={cn('font-medium', cat.percentage <= 50 && 'text-amber-600 dark:text-amber-400')}>{cat.percentage <= 50 && <AlertTriangle className="inline h-3 w-3 mr-1" />}{cat.category}</span>
                  <span className="text-muted-foreground">{cat.connected}/{cat.total} · {cat.percentage}%</span>
                </div>
                <div className="h-2 rounded-full bg-muted overflow-hidden"><div className={cn('h-full rounded-full transition-all duration-700', cat.percentage === 100 ? 'bg-emerald-500' : cat.percentage >= 50 ? 'bg-blue-500' : 'bg-amber-500')} style={{ width: `${cat.percentage}%` }} /></div>
              </div>
            ))}
          </div>
        </section>
        {weakest && weakest.percentage < 50 && (
          <div className="rounded-lg border border-amber-200 dark:border-amber-800/50 bg-amber-50 dark:bg-amber-950/30 p-4">
            <div className="flex items-center gap-2 mb-2"><AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" /><span className="text-sm font-semibold text-amber-800 dark:text-amber-300">Critical Gap Detected</span></div>
            <p className="text-xs text-amber-700 dark:text-amber-400 leading-relaxed"><strong>{weakest.category}</strong> is only {weakest.percentage}% covered. This represents the largest untapped search space.</p>
          </div>
        )}
        <section>
          <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3">Suggested Sources (ranked)</h3>
          <div className="space-y-2">
            {suggested.map((dim, i) => {
              const sc = STATUS_CONFIG[dim.status];
              return (
                <div key={dim.id} className="rounded-lg border border-border bg-card p-4 hover:border-primary/40 transition-colors">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className={cn('h-7 w-7 rounded-full flex items-center justify-center shrink-0 text-xs font-bold', i === 0 ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400' : i === 1 ? 'bg-blue-500/15 text-blue-700 dark:text-blue-400' : 'bg-muted text-muted-foreground')}>{i + 1}</div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap"><h4 className="text-sm font-semibold">{dim.name}</h4><Badge variant="secondary" className={cn('text-[10px] px-1.5 py-0', sc.color)}>{sc.label}</Badge></div>
                        <p className="text-xs text-muted-foreground mt-1">{dim.description}</p>
                        <p className="text-xs mt-2 text-foreground/80 leading-relaxed">{dim.reason}</p>
                      </div>
                    </div>
                    <div className="text-right shrink-0"><div className="text-lg font-bold">{dim.score}</div><div className="text-[10px] text-muted-foreground">impact score</div></div>
                  </div>
                  <div className="flex items-center gap-3 mt-3 pt-2 border-t border-border/50 text-[11px] text-muted-foreground"><span>{dim.featureKeys.length} features</span><span>·</span><span>Priority {dim.priority}/5</span><span>·</span><span>{dim.category}</span></div>
                </div>
              );
            })}
          </div>
        </section>
        <div className="rounded-lg bg-muted/50 border border-border p-4 text-center">
          <BarChart3 className="h-5 w-5 mx-auto text-muted-foreground mb-2" />
          <p className="text-xs text-muted-foreground">Priority = dimension gap + feature density + manual priority (1-5).</p>
        </div>
      </div>
    </div>
  );
}


