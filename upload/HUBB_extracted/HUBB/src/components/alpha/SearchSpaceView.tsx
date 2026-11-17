'use client';

import { useState, useMemo } from 'react';
import { cn } from '@/lib/utils';
import { ALPHA_DIMENSIONS } from '@/data/alpha-dimensions';
import { MODULE_LABELS } from '@/types/alpha-universe';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Separator } from '@/components/ui/separator';
import { Play, Sparkles, Layers, Activity, Cpu, RotateCw } from 'lucide-react';

const MI: Record<string, React.ReactNode> = { quantforge: <Layers className="h-4 w-4" />, quantmacro: <Activity className="h-4 w-4" />, quantmind: <Cpu className="h-4 w-4" /> };

export function SearchSpaceView() {
  const [enabled, setEnabled] = useState<Set<string>>(() => new Set(ALPHA_DIMENSIONS.filter(d => d.status === 'connected').map(d => d.id)));
  const [isRunning, setIsRunning] = useState(false);
  const [runProgress, setRunProgress] = useState(0);
  const active = ALPHA_DIMENSIONS.filter(d => enabled.has(d.id));
  const pairs = Math.round((active.length * (active.length - 1)) / 2);
  const feats = active.reduce((s, d) => s + d.featureKeys.length, 0);
  const byModule = useMemo(() => [...new Set(ALPHA_DIMENSIONS.map(d => d.module))].map(m => ({ module: m, dimensions: ALPHA_DIMENSIONS.filter(d => d.module === m) })), []);
  const toggle = (id: string) => setEnabled(p => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const suggest = () => { const ex = ALPHA_DIMENSIONS.filter(d => !enabled.has(d.id) && (d.status === 'connected' || d.status === 'partial')).sort((a, b) => b.priority - a.priority); if (ex[0]) setEnabled(p => new Set([...p, ex[0].id])); };
  const run = () => { if (isRunning) return; setIsRunning(true); setRunProgress(0); let p = 0; const iv = setInterval(() => { p += Math.random() * 8 + 2; if (p >= 100) { p = 100; clearInterval(iv); setTimeout(() => setIsRunning(false), 600); } setRunProgress(Math.min(p, 100)); }, 400); };
  return (
    <div className="flex flex-col h-full overflow-hidden">
      <div className="shrink-0 border-b border-border px-5 py-4">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold">Search Space Configuration</h2>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={suggest} disabled={isRunning} className="text-xs h-7 gap-1"><Sparkles className="h-3 w-3" /> Suggest</Button>
            <Button size="sm" onClick={run} disabled={isRunning || active.length < 2} className="text-xs h-7 gap-1">{isRunning ? <RotateCw className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />}{isRunning ? 'Running...' : 'Run Search'}</Button>
          </div>
        </div>
        <div className="flex items-center gap-4 text-xs text-muted-foreground">
          <span><span className="text-foreground font-semibold text-sm">{active.length}</span> dimensions</span>
          <span><span className="text-foreground font-semibold text-sm">{pairs}</span> combo pairs</span>
          <span><span className="text-foreground font-semibold text-sm">{feats}</span> features</span>
        </div>
        {isRunning && (<div className="mt-3"><div className="h-1.5 rounded-full bg-muted overflow-hidden"><div className="h-full rounded-full bg-primary transition-all duration-300" style={{ width: `${runProgress}%` }} /></div><p className="text-[10px] text-muted-foreground mt-1">Testing {active.length} dimensions... {Math.round(runProgress)}%</p></div>)}
      </div>
      <div className="flex-1 overflow-y-auto p-5 space-y-6">
        {byModule.map(g => {
          const me = g.dimensions.filter(d => enabled.has(d.id)).length;
          return (
            <section key={g.module}>
              <div className="flex items-center gap-2 mb-2"><span className="text-muted-foreground">{MI[g.module]}</span><h3 className="text-sm font-semibold">{MODULE_LABELS[g.module]}</h3><Badge variant="outline" className="text-[10px]">{me}/{g.dimensions.length}</Badge></div>
              <div className="space-y-0 rounded-lg border border-border overflow-hidden">
                {g.dimensions.map((dim, i) => {
                  const ck = enabled.has(dim.id);
                  const off = dim.status === 'planned' || dim.status === 'coming-soon';
                  return (<div key={dim.id}>{i > 0 && <Separator />}<label className={cn('flex items-center gap-3 px-3 py-2.5 cursor-pointer transition-colors', ck ? 'bg-primary/5' : 'hover:bg-muted/50', off && 'opacity-50 cursor-not-allowed')}><Checkbox checked={ck} onCheckedChange={() => !off && toggle(dim.id)} disabled={off} /><div className="flex-1 min-w-0"><div className="flex items-center gap-2"><span className="text-sm font-medium">{dim.name}</span>{off && <Badge variant="outline" className="text-[9px] px-1 py-0 text-muted-foreground">{dim.status.replace('-', ' ')}</Badge>}</div><span className="text-[11px] text-muted-foreground">{dim.featureKeys.length} features</span></div>{dim.avgSharpe !== null && <span className={cn('text-xs font-serif font-medium', dim.avgSharpe >= 1.0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground')}>S={dim.avgSharpe.toFixed(2)}</span>}</label></div>);
                })}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}


