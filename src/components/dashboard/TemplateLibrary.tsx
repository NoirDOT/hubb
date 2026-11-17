'use client';

import { useAppStore } from '@/lib/store';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  BookOpen,
  Search,
  ArrowRight,
  TrendingUp,
  TrendingDown,
  Activity,
  BarChart3,
  Zap,
  Target,
  Layers,
  Gauge,
  Waves,
  GitBranch,
  Scaling,
  Timer,
  Funnel,
  Radar,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useState, useMemo } from 'react';

interface StrategyTemplate {
  id: string;
  name: string;
  category: string;
  description: string;
  icon: React.ElementType;
  params: string[];
  paramsJson?: string;
}

const TEMPLATES: StrategyTemplate[] = [
  {
    id: 'rsi-mean-reversion',
    name: 'RSI Mean Reversion',
    category: 'Mean Reversion',
    description: 'Buy oversold, sell overbought RSI levels. Classic fade of momentum extremes.',
    icon: Activity,
    params: ['RSI Period', 'Oversold', 'Overbought'],
  },
  {
    id: 'bollinger-bounce',
    name: 'Bollinger Bands Bounce',
    category: 'Mean Reversion',
    description: 'Trade bounces off Bollinger Band extremes with statistical edge.',
    icon: Waves,
    params: ['BB Period', 'Std Dev'],
  },
  {
    id: 'macd-crossover',
    name: 'MACD Crossover',
    category: 'Trend Following',
    description: 'Enter on MACD/Signal crossovers. Classic momentum trend-following approach.',
    icon: GitBranch,
    params: ['Fast EMA', 'Slow EMA', 'Signal'],
  },
  {
    id: 'ma-golden-cross',
    name: 'Golden Cross / Death Cross',
    category: 'Trend Following',
    description: 'Fast/slow MA crossover system. The foundational trend strategy.',
    icon: TrendingUp,
    params: ['Fast MA', 'Slow MA'],
  },
  {
    id: 'atr-trend-filter',
    name: 'ATR Trend Filter',
    category: 'Trend Following',
    description: 'Long only above trend MA with ATR-based pullback entries.',
    icon: Gauge,
    params: ['MA Period', 'ATR Period', 'Pullback ATR'],
  },
  {
    id: 'dual-momentum',
    name: 'Dual Momentum',
    category: 'Momentum',
    description: 'Combine absolute and relative momentum for regime-aware allocation.',
    icon: Zap,
    params: ['Lookback', 'Threshold'],
  },
  {
    id: 'breakout-channel',
    name: 'Donchian Breakout',
    category: 'Momentum',
    description: 'Enter on N-day high/low breakouts. Turtle trading inspired.',
    icon: Target,
    params: ['Channel Period', 'Exit Period'],
  },
  {
    id: 'vwap-reversion',
    name: 'VWAP Mean Reversion',
    category: 'Mean Reversion',
    description: 'Fade extreme deviations from VWAP with volume confirmation.',
    icon: BarChart3,
    params: ['VWAP Period', 'Deviation'],
  },
  {
    id: 'parabolic-sar',
    name: 'Parabolic SAR',
    category: 'Trend Following',
    description: 'Trail stops with Parabolic SAR for trend riding with protection.',
    icon: Timer,
    params: ['Step', 'Max Step'],
  },
  {
    id: 'ichimoku-cloud',
    name: 'Ichimoku Cloud',
    category: 'Trend Following',
    description: 'Full Ichimoku system with Tenkan/Kijun crosses and cloud confirmation.',
    icon: Layers,
    params: ['Tenkan', 'Kijun', 'Senkou'],
  },
  {
    id: 'mean-rev-pairs',
    name: 'Pairs Mean Reversion',
    category: 'Mean Reversion',
    description: 'Trade spread between correlated instruments when z-score diverges.',
    icon: Scaling,
    params: ['Lookback', 'Z-Score Entry', 'Z-Score Exit'],
  },
  {
    id: 'volatility-breakout',
    name: 'Volatility Breakout',
    category: 'Momentum',
    description: 'Enter when price breaks out of a contracting volatility range.',
    icon: Zap,
    params: ['ATR Period', 'Multiplier'],
  },
  {
    id: 'mean-rev-keltner',
    name: 'Keltner Channel Reversion',
    category: 'Mean Reversion',
    description: 'Fade Keltner Channel extremes using EMA and ATR bands.',
    icon: Funnel,
    params: ['EMA Period', 'ATR Period', 'Multiplier'],
  },
  {
    id: 'trend-strength',
    name: 'ADX Trend Strength',
    category: 'Trend Following',
    description: 'Use ADX to filter weak trends and only trade when momentum is strong.',
    icon: Radar,
    params: ['ADX Period', 'Threshold'],
  },
  {
    id: 'stochastic-reversal',
    name: 'Stochastic Reversal',
    category: 'Mean Reversion',
    description: 'Trade reversals at Stochastic overbought/oversold extremes.',
    icon: TrendingDown,
    params: ['K Period', 'D Period', 'Overbought', 'Oversold'],
  },
  {
    id: 'multi-timeframe-ma',
    name: 'Multi-Timeframe MA',
    category: 'Trend Following',
    description: 'Align signals across multiple timeframes using moving average trends.',
    icon: Layers,
    params: ['Short MA', 'Medium MA', 'Long MA'],
  },
];

const CATEGORIES = [...new Set(TEMPLATES.map((t) => t.category))];

const CATEGORY_TAGS: Record<string, string> = {
  'Mean Reversion': 'pepy-tag-green',
  'Trend Following': 'pepy-tag-blue',
  'Momentum': 'pepy-tag-orange',
};

export function TemplateLibrary() {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');

  const filteredTemplates = useMemo(() => {
    return TEMPLATES.filter((t) => {
      const matchesSearch =
        !search ||
        t.name.toLowerCase().includes(search.toLowerCase()) ||
        t.description.toLowerCase().includes(search.toLowerCase());
      const matchesCategory =
        categoryFilter === 'all' || t.category === categoryFilter;
      return matchesSearch && matchesCategory;
    });
  }, [search, categoryFilter]);

  const handleUseTemplate = (templateId: string) => {
    // Load the strategy config into the store and navigate to backtest
    const template = TEMPLATES.find((t) => t.id === templateId);
    if (template) {
      const store = useAppStore.getState();
      // Template IDs have "tpl-" prefix; strategy IDs don't.
      const strategyId = templateId.replace(/^tpl-/, '');
      const matchingStrategy = store.strategies.find(
        (s) => s.id === strategyId || s.id === templateId
      );
      if (matchingStrategy) {
        store.selectStrategy(matchingStrategy.id);
        // Apply the template's default params
        try {
          const params = JSON.parse(template.paramsJson ?? "{}");
          for (const [key, value] of Object.entries(params)) {
            store.updateParam(key, value as number);
          }
        } catch {
          // paramsJson parse error — keep strategy defaults
        }
        // Show success toast
        store.setImportNotification?.({
          type: 'success',
          message: `Template "${template.name}" loaded. Review and run backtest.`,
          strategyName: matchingStrategy.name,
          timestamp: Date.now(),
        });
      } else {
        // No matching strategy — still set params and notify
        try {
          const params = JSON.parse(template.paramsJson ?? "{}");
          for (const [key, value] of Object.entries(params)) {
            store.updateParam(key, value as number);
          }
        } catch {}
        store.setImportNotification?.({
          type: 'info',
          message: `Template "${template.name}" params applied. Select a strategy to backtest.`,
          timestamp: Date.now(),
        });
      }
      // Navigate to the backtest section
      window.dispatchEvent(
        new CustomEvent('quant-hub:navigate', {
          detail: { project: 'quantforge', section: 'backtest' },
        })
      );
    }
  };

  return (
    <div className="space-y-0">
      {/* Search & Filter */}
      <section className="pt-6 pb-4 border-b border-rule space-y-3">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 muted-text" />
          <Input
            placeholder="Search templates..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9 h-8 text-xs"
          />
        </div>
        <div className="flex gap-1 flex-wrap">
          <Button
            variant={categoryFilter === 'all' ? 'default' : 'outline'}
            size="sm"
            className={cn(
              'h-7 text-[10px] pepy-btn-outline',
              categoryFilter === 'all' && 'pepy-btn-primary',
            )}
            onClick={() => setCategoryFilter('all')}
          >
            All
          </Button>
          {CATEGORIES.map((cat) => (
            <Button
              key={cat}
              variant={categoryFilter === cat ? 'default' : 'outline'}
              size="sm"
              className={cn(
                'h-7 text-[10px] pepy-btn-outline',
                categoryFilter === cat && 'pepy-btn-primary',
              )}
              onClick={() => setCategoryFilter(cat)}
            >
              {cat}
            </Button>
          ))}
        </div>
      </section>

      {/* Template Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-0">
        {filteredTemplates.map((template) => {
          const Icon = template.icon;
          const categoryTag = CATEGORY_TAGS[template.category] || 'pepy-tag';

          return (
            <div
              key={template.id}
              className="pt-4 pb-3 px-4 border-b border-rule hover:bg-accent/5 transition-colors group"
            >
              <div className="flex items-start gap-3 mb-3">
                <div className="p-2 border border-rule">
                  <Icon className="w-5 h-5 ink-text" />
                </div>
                <div className="flex-1 min-w-0">
                  <h4 className="pepy-heading-md truncate">
                    {template.name}
                  </h4>
                  <span className={categoryTag}>
                    {template.category}
                  </span>
                </div>
              </div>

              <p className="pepy-body-serif muted-text leading-relaxed mb-3">
                {template.description}
              </p>

              {/* Params preview */}
              <div className="flex flex-wrap gap-1 mb-3">
                {template.params.map((param) => (
                  <span
                    key={param}
                    className="pepy-tag"
                  >
                    {param}
                  </span>
                ))}
              </div>

              <Button
                variant="outline"
                size="sm"
                className="w-full h-7 text-xs pepy-btn-outline group-hover:pepy-btn-primary transition-colors"
                onClick={() => handleUseTemplate(template.id)}
              >
                Use Template
                <ArrowRight className="w-3 h-3 ml-1.5" />
              </Button>
            </div>
          );
        })}
      </div>

      {filteredTemplates.length === 0 && (
        <section className="pt-6 pb-4 border-b border-rule">
          <div className="text-center space-y-2">
            <BookOpen className="w-8 h-8 muted-text/30 mx-auto" />
            <p className="pepy-label">
              No templates match your search
            </p>
          </div>
        </section>
      )}
    </div>
  );
}
