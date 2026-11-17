'use client';

import { AlphaDimension, MODULE_LABELS, STATUS_CONFIG } from '@/types/alpha-universe';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { X, ExternalLink, Sparkles, TrendingUp, Target, Zap } from 'lucide-react';

interface DimensionDetailProps { dimension: AlphaDimension; onClose: () => void; }

export function DimensionDetail({ dimension, onClose }: DimensionDetailProps) {
  const statusCfg = STATUS_CONFIG[dimension.status];
  const isActive = dimension.status === 'connected' || dimension.status === 'partial';
  return (
    <div className="w-full lg:w-[380px] border-l border-border bg-card overflow-y-auto">
      <div className="sticky top-0 z-10 bg-card/95 backdrop-blur-sm border-b border-border px-5 py-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Badge variant="secondary" className={cn('text-[11px]', statusCfg.color)}><span className={cn('inline-block h-2 w-2 rounded-full mr-1.5', statusCfg.dotColor)} />{statusCfg.label}</Badge>
            <Badge variant="outline" className="text-[11px]">{MODULE_LABELS[dimension.module]}</Badge>
          </div>
          <button onClick={onClose} className="h-7 w-7 rounded-md hover:bg-muted flex items-center justify-center transition-colors" aria-label="Close"><X className="h-4 w-4" /></button>
        </div>
        <h2 className="text-lg font-bold mt-3">{dimension.name}</h2>
        <p className="text-sm text-muted-foreground mt-1">{dimension.description}</p>
      </div>
      <div className="p-5 space-y-6">
        {!isActive && dimension.coverageNote && (
          <div className="rounded-lg border border-blue-200 dark:border-blue-800/50 bg-blue-50 dark:bg-blue-950/30 p-3">
            <p className="text-xs font-medium text-blue-800 dark:text-blue-300 flex items-center gap-1.5"><ExternalLink className="h-3.5 w-3.5" /> Why add this</p>
            <p className="text-xs text-blue-700 dark:text-blue-400 mt-1">{dimension.coverageNote}</p>
          </div>
        )}
        {isActive && (
          <div className="grid grid-cols-2 gap-3">
            <StatCard icon={<Sparkles className="h-4 w-4 text-amber-500" />} label="Signals Found" value={dimension.signalCount.toString()} sub={`${dimension.edgeFound} with verified edge`} />
            <StatCard icon={<Target className="h-4 w-4 text-emerald-500" />} label="Hit Rate" value={dimension.hitRate !== null ? `${dimension.hitRate}%` : '—'} sub={`${dimension.hypothesesTested} hypotheses tested`} />
            <StatCard icon={<TrendingUp className="h-4 w-4 text-blue-500" />} label="Avg Sharpe" value={dimension.avgSharpe !== null ? dimension.avgSharpe.toFixed(2) : '—'} sub={dimension.avgSharpe && dimension.avgSharpe > 1.0 ? 'Strong performer' : dimension.avgSharpe ? 'Moderate' : ''} />
            <StatCard icon={<Zap className="h-4 w-4 text-purple-500" />} label="Priority" value={`${dimension.priority}/5`} sub={dimension.lastTested ? `Last: ${new Date(dimension.lastTested).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : 'Not yet tested'} />
          </div>
        )}
        <div>
          <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">Feature Vectors ({dimension.featureKeys.length})</h3>
          <div className="flex flex-wrap gap-1.5">{dimension.featureKeys.map(key => <Badge key={key} variant="outline" className="font-serif text-[10px]">{key}</Badge>)}</div>
        </div>
        <div className="space-y-2 pt-2 border-t border-border">
          <div className="flex justify-between text-xs"><span className="text-muted-foreground">Category</span><span className="font-medium">{dimension.category}</span></div>
          <div className="flex justify-between text-xs"><span className="text-muted-foreground">Owning Module</span><span className="font-medium">{MODULE_LABELS[dimension.module]}</span></div>
          <div className="flex justify-between text-xs"><span className="text-muted-foreground">Status</span><span className="font-medium capitalize">{dimension.status.replace('-', ' ')}</span></div>
        </div>
      </div>
    </div>
  );
}

function StatCard({ icon, label, value, sub }: { icon: React.ReactNode; label: string; value: string; sub: string }) {
  return (
    <div className="rounded-lg border border-border bg-background/50 p-3">
      <div className="flex items-center gap-1.5 mb-1">{icon}<span className="text-[11px] text-muted-foreground">{label}</span></div>
      <div className="text-xl font-bold">{value}</div>
      <p className="text-[10px] text-muted-foreground mt-0.5">{sub}</p>
    </div>
  );
}


