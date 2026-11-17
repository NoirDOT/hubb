'use client';

import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { AlphaDimension, MODULE_LABELS, STATUS_CONFIG } from '@/types/alpha-universe';
import { Activity, BarChart3, Cpu, Brain } from 'lucide-react';

const MODULE_ICONS: Record<string, React.ReactNode> = {
  quantforge: <BarChart3 className="h-3.5 w-3.5" />,
  quantmacro: <Activity className="h-3.5 w-3.5" />,
  quantmind:  <Brain className="h-3.5 w-3.5" />,
  quantloop: <Cpu className="h-3.5 w-3.5" />,
};

interface DimensionCardProps {
  dimension: AlphaDimension;
  onClick: (dimension: AlphaDimension) => void;
  isSelected?: boolean;
}

export function DimensionCard({ dimension, onClick, isSelected }: DimensionCardProps) {
  const statusCfg = STATUS_CONFIG[dimension.status];
  const isActive = dimension.status === 'connected' || dimension.status === 'partial';
  return (
    <button
      onClick={() => onClick(dimension)}
      className={cn(
        'w-full text-left rounded-lg border p-4 transition-all duration-200 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        isSelected ? 'border-primary ring-2 ring-primary/20 bg-primary/5' : 'border-border hover:border-primary/40 bg-card',
        !isActive && 'opacity-75',
      )}
    >
      <div className="flex items-start justify-between gap-2 mb-2">
        <h3 className="font-semibold text-sm leading-tight">{dimension.name}</h3>
        <Badge variant="secondary" className={cn('shrink-0 text-[10px] px-1.5 py-0', statusCfg.color)}>
          <span className={cn('inline-block h-1.5 w-1.5 rounded-full mr-1', statusCfg.dotColor)} />
          {statusCfg.label}
        </Badge>
      </div>
      <p className="text-xs text-muted-foreground line-clamp-2 mb-3">{dimension.description}</p>
      <div className="flex items-center justify-between text-[11px] text-muted-foreground mb-3">
        <span className="flex items-center gap-1">{MODULE_ICONS[dimension.module]}{MODULE_LABELS[dimension.module]}</span>
        <span>{dimension.featureKeys.length} features</span>
      </div>
      {isActive && (
        <div className="flex items-center gap-4 pt-2 border-t border-border/50">
          <div className="text-center"><div className="text-sm font-semibold text-foreground">{dimension.signalCount}</div><div className="text-[10px] text-muted-foreground">signals</div></div>
          <div className="text-center"><div className="text-sm font-semibold text-foreground">{dimension.hypothesesTested}</div><div className="text-[10px] text-muted-foreground">tested</div></div>
          <div className="text-center"><div className="text-sm font-semibold text-foreground">{dimension.avgSharpe !== null ? dimension.avgSharpe.toFixed(2) : '—'}</div><div className="text-[10px] text-muted-foreground">avg Sharpe</div></div>
          <div className="text-center"><div className="text-sm font-semibold text-foreground">{dimension.hitRate !== null ? `${dimension.hitRate}%` : '—'}</div><div className="text-[10px] text-muted-foreground">hit rate</div></div>
        </div>
      )}
    </button>
  );
}


