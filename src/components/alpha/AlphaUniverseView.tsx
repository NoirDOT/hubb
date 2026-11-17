'use client';

import { useState } from 'react';
import { cn } from '@/lib/utils';
import { ALPHA_DIMENSIONS, getDimensionStats, getCategoryCoverage } from '@/data/alpha-dimensions';
import { AlphaDimension, DimensionCategory } from '@/types/alpha-universe';
import { DimensionCard } from './DimensionCard';
import { DimensionDetail } from './DimensionDetail';
import { Database, Layers, Radio, Globe } from 'lucide-react';

const CAT_ICONS: Record<DimensionCategory, React.ReactNode> = {
  'Market Data': <Database className="h-4 w-4" />, 'Technical': <Layers className="h-4 w-4" />,
  'Macro & Fundamental': <Globe className="h-4 w-4" />, 'Alternative': <Radio className="h-4 w-4" />,
  'Sentiment': <Radio className="h-4 w-4" />, 'Derivatives': <Layers className="h-4 w-4" />, 'Experimental': <Globe className="h-4 w-4" />,
};

export function AlphaUniverseView() {
  const [selected, setSelected] = useState<AlphaDimension | null>(null);
  const [filter, setFilter] = useState<'all' | DimensionCategory>('all');
  const stats = getDimensionStats();
  const coverage = getCategoryCoverage();
  const categories = [...new Set(ALPHA_DIMENSIONS.map(d => d.category))];
  const filtered = filter === 'all' ? ALPHA_DIMENSIONS : ALPHA_DIMENSIONS.filter(d => d.category === filter);
  return (
    <div className="flex flex-col lg:flex-row h-full">
      <div className="flex-1 min-w-0 overflow-y-auto">
        <div className="sticky top-0 z-10 bg-background/95 backdrop-blur-sm border-b border-border px-5 py-3">
          <div className="flex flex-wrap items-center gap-3 mb-3">
            <h2 className="text-sm font-semibold">Alpha Universe</h2>
            <div className="flex items-center gap-2 ml-auto">
              <SP label="Connected" count={stats.connected} color="text-emerald-600 dark:text-emerald-400" />
              <SP label="Partial" count={stats.partial} color="text-amber-600 dark:text-amber-400" />
              <SP label="Planned" count={stats.planned} color="text-blue-600 dark:text-blue-400" />
              <SP label="Coming Soon" count={stats.comingSoon} color="text-zinc-500" />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">{stats.total} dimensions · {stats.connected + stats.partial} active · <span className="text-foreground font-medium">{stats.totalSignals} signals</span> discovered · <span className="text-foreground font-medium">{stats.totalHypotheses} hypotheses</span> tested</p>
        </div>
        <div className="px-5 py-3 border-b border-border/50 flex flex-wrap gap-1.5">
          <button onClick={() => setFilter('all')} className={cn('px-2.5 py-1 rounded-full text-xs font-medium transition-colors', filter === 'all' ? 'bg-foreground text-background' : 'bg-muted text-muted-foreground hover:bg-muted/80')}>All ({stats.total})</button>
          {categories.map(cat => { const c = ALPHA_DIMENSIONS.filter(d => d.category === cat).length; return <button key={cat} onClick={() => setFilter(cat)} className={cn('px-2.5 py-1 rounded-full text-xs font-medium transition-colors', filter === cat ? 'bg-foreground text-background' : 'bg-muted text-muted-foreground hover:bg-muted/80')}>{cat} ({c})</button>; })}
        </div>
        <div className="p-5 space-y-6">
          {coverage.filter(cg => filter === 'all' || cg.category === filter).map(cg => (
            <section key={cg.category}>
              <div className="flex items-center gap-2 mb-3">
                {CAT_ICONS[cg.category]}<h3 className="text-sm font-semibold">{cg.category}</h3>
                <span className="text-xs text-muted-foreground">{cg.connected}/{cg.total} active</span>
                <div className="flex-1 h-1.5 rounded-full bg-muted ml-2 overflow-hidden"><div className="h-full rounded-full bg-emerald-500 transition-all duration-500" style={{ width: `${cg.percentage}%` }} /></div>
                <span className="text-[10px] text-muted-foreground w-8 text-right">{cg.percentage}%</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">{cg.dimensions.map(dim => <DimensionCard key={dim.id} dimension={dim} onClick={setSelected} isSelected={selected?.id === dim.id} />)}</div>
            </section>
          ))}
        </div>
      </div>
      {selected && <DimensionDetail dimension={selected} onClose={() => setSelected(null)} />}
    </div>
  );
}
function SP({ label, count, color }: { label: string; count: number; color: string }) { if (count === 0) return null; return <span className={cn('text-xs font-medium', color)}>{count} {label}</span>; }


