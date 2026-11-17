"use client";

import { useState, useCallback } from "react";
import {
  ArrowRight, ArrowLeft, Check, Loader2, Plus, X,
  TrendingUp, TrendingDown, Target, Shield, Filter, Zap,
  Activity, DollarSign, Clock, AlertCircle,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";
import { useAppStore } from "@/lib/store";

// ════════════════════════════════════════════════════════════════════════
// Strategy Builder Wizard
//
// Based on Kieran Duff's handbook — every strategy has 4 components:
//   1. Entry rules — when to open a position
//   2. Exit rules — when to close (stop loss, take profit, time exit)
//   3. Position sizing — how much capital per trade
//   4. Filters — when to stay OUT of the market
//
// This wizard walks the user through composing these 4 components,
// then generates a StrategyDefinition JSON that gets saved to the
// registry + can be backtested immediately.
// ════════════════════════════════════════════════════════════════════════

type WizardStep = 0 | 1 | 2 | 3 | 4;

interface EntryRule {
  id: string;
  indicator: string;
  period: number;
  condition: string;
  threshold: number;
  direction: "LONG" | "SHORT";
}

interface ExitConfig {
  stopLossType: "none" | "fixed_pct" | "atr_based";
  stopLossValue: number;
  takeProfitType: "none" | "fixed_rr" | "fixed_pct";
  takeProfitValue: number;
  timeExitBars: number;
}

interface SizingConfig {
  method: "fixed_fractional" | "volatility_adjusted";
  riskPerTradePct: number;
  maxPositionPct: number;
}

interface FilterConfig {
  trendFilter: "none" | "above_200ma" | "below_200ma" | "above_50ma";
  volatilityFilter: "none" | "atr_above" | "atr_below";
  volatilityThreshold: number;
  sessionFilter: "none" | "london" | "ny" | "asian" | "london_ny";
}

const INDICATORS = [
  { id: "RSI", label: "RSI (Relative Strength Index)", defaultPeriod: 14, defaultThreshold: 30 },
  { id: "EMA", label: "EMA (Exponential Moving Average)", defaultPeriod: 20, defaultThreshold: 0 },
  { id: "SMA", label: "SMA (Simple Moving Average)", defaultPeriod: 50, defaultThreshold: 0 },
  { id: "BB", label: "Bollinger Bands", defaultPeriod: 20, defaultThreshold: 2 },
  { id: "MACD", label: "MACD", defaultPeriod: 12, defaultThreshold: 0 },
  { id: "ATR", label: "ATR (Average True Range)", defaultPeriod: 14, defaultThreshold: 0 },
  { id: "DONCHIAN", label: "Donchian Channel", defaultPeriod: 20, defaultThreshold: 0 },
  { id: "STOCH", label: "Stochastic", defaultPeriod: 14, defaultThreshold: 20 },
];

const CONDITIONS = [
  { id: "cross_above", label: "crosses above" },
  { id: "cross_below", label: "crosses below" },
  { id: "greater_than", label: "is above" },
  { id: "less_than", label: "is below" },
  { id: "breakout_above", label: "breaks out above" },
  { id: "breakout_below", label: "breaks out below" },
];

const STEPS = [
  { id: 0, label: "Entry", icon: TrendingUp, description: "When to open a position" },
  { id: 1, label: "Exit", icon: Target, description: "When to close (stop / target / time)" },
  { id: 2, label: "Sizing", icon: DollarSign, description: "How much capital per trade" },
  { id: 3, label: "Filters", icon: Filter, description: "When to stay OUT" },
  { id: 4, label: "Generate", icon: Zap, description: "Build + save the strategy" },
];

export function StrategyBuilderPage({ onNavigate }: { onNavigate?: (section: string) => void }) {
  const { toast } = useToast();
  const selectStrategy = useAppStore((s) => s.selectStrategy);
  const setStrategies = useAppStore((s) => s.setStrategies);

  const [step, setStep] = useState<WizardStep>(0);
  const [strategyName, setStrategyName] = useState("");
  const [strategyDescription, setStrategyDescription] = useState("");

  // Entry rules
  const [entryRules, setEntryRules] = useState<EntryRule[]>([
    { id: "entry_1", indicator: "RSI", period: 14, condition: "cross_below", threshold: 30, direction: "LONG" },
  ]);

  // Exit config
  const [exitConfig, setExitConfig] = useState<ExitConfig>({
    stopLossType: "fixed_pct",
    stopLossValue: 2,
    takeProfitType: "fixed_rr",
    takeProfitValue: 3,
    timeExitBars: 0,
  });

  // Sizing config
  const [sizingConfig, setSizingConfig] = useState<SizingConfig>({
    method: "fixed_fractional",
    riskPerTradePct: 1,
    maxPositionPct: 10,
  });

  // Filter config
  const [filterConfig, setFilterConfig] = useState<FilterConfig>({
    trendFilter: "none",
    volatilityFilter: "none",
    volatilityThreshold: 0,
    sessionFilter: "none",
  });

  const [generating, setGenerating] = useState(false);

  const addEntryRule = useCallback(() => {
    setEntryRules((prev) => [
      ...prev,
      { id: `entry_${prev.length + 1}_${Date.now()}`, indicator: "RSI", period: 14, condition: "cross_below", threshold: 30, direction: "LONG" },
    ]);
  }, []);

  const removeEntryRule = useCallback((id: string) => {
    setEntryRules((prev) => prev.filter((r) => r.id !== id));
  }, []);

  const updateEntryRule = useCallback((id: string, updates: Partial<EntryRule>) => {
    setEntryRules((prev) => prev.map((r) => (r.id === id ? { ...r, ...updates } : r)));
  }, []);

  const handleGenerate = async () => {
    if (!strategyName.trim()) {
      toast({ title: "Name required", description: "Give your strategy a name before generating.", variant: "destructive" });
      return;
    }
    if (entryRules.length === 0) {
      toast({ title: "No entry rules", description: "Add at least one entry rule.", variant: "destructive" });
      return;
    }

    setGenerating(true);
    try {
      // Build the strategy JSON from the 4 components
      const strategyId = `custom_${strategyName.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 40)}_${Date.now() % 10000}`;

      const indicators = entryRules.map((r) => {
        const ind = INDICATORS.find((i) => i.id === r.indicator);
        return {
          id: `${r.indicator.toLowerCase()}_${r.id}`,
          type: r.indicator,
          period: r.period,
        };
      });

      const entryRulesJson = entryRules.map((r) => {
        const indId = `${r.indicator.toLowerCase()}_${r.id}`;
        const desc = `${r.indicator}(${r.period}) ${r.condition.replace(/_/g, " ")} ${r.threshold}`;
        return {
          id: r.id,
          description: desc,
          left: indId,
          op: r.condition,
          right: String(r.threshold),
        };
      });

      // Exit rules
      const exitRulesJson: any[] = [];
      if (exitConfig.stopLossType !== "none" && exitConfig.stopLossValue > 0) {
        exitRulesJson.push({
          id: "exit_stop",
          description: `Stop loss: ${exitConfig.stopLossType === "fixed_pct" ? exitConfig.stopLossValue + "%" : exitConfig.stopLossValue + "x ATR"}`,
          left: "bars_held",
          op: "greater_than",
          right: "0", // placeholder — actual stop logic handled by engine
        });
      }
      if (exitConfig.timeExitBars > 0) {
        exitRulesJson.push({
          id: "exit_time",
          description: `Time exit: after ${exitConfig.timeExitBars} bars`,
          left: "bars_held",
          op: "greater_than_equal",
          right: String(exitConfig.timeExitBars),
        });
      }

      // Build paramDefs from entry rules + sizing
      const paramDefs = entryRules.map((r) => ({
        name: `${r.indicator.toLowerCase()}_period`,
        label: `${r.indicator} Period`,
        defaultValue: r.period,
        min: 2,
        max: 200,
        step: 1,
        description: `Lookback period for ${r.indicator}`,
      })).concat([
        { name: "risk_per_trade", label: "Risk Per Trade (%)", defaultValue: sizingConfig.riskPerTradePct, min: 0.1, max: 10, step: 0.1, description: "Percentage of equity risked per trade" },
        { name: "stop_loss_pct", label: "Stop Loss (%)", defaultValue: exitConfig.stopLossValue, min: 0, max: 20, step: 0.1, description: "Stop loss as % adverse move" },
        { name: "take_profit_rr", label: "Take Profit (R:R)", defaultValue: exitConfig.takeProfitValue, min: 0, max: 20, step: 0.1, description: "Reward-to-risk ratio for take profit" },
      ]);

      const defaultParams: Record<string, number> = {};
      entryRules.forEach((r) => {
        defaultParams[`${r.indicator.toLowerCase()}_period`] = r.period;
      });
      defaultParams.risk_per_trade = sizingConfig.riskPerTradePct;
      defaultParams.stop_loss_pct = exitConfig.stopLossType === "fixed_pct" ? exitConfig.stopLossValue : 2;
      defaultParams.take_profit_rr = exitConfig.takeProfitType === "fixed_rr" ? exitConfig.takeProfitValue : 3;

      const body = {
        id: strategyId,
        name: strategyName,
        description: strategyDescription || `${entryRules.length} entry rules · ${exitConfig.stopLossType} stop · ${sizingConfig.method} sizing`,
        category: "Custom Built",
        indicators,
        entryRules: entryRulesJson,
        exitRules: exitRulesJson,
        paramDefs,
        defaultParams,
        // Store the 4-component config for the UI to read back
        _builderConfig: { entryRules, exitConfig, sizingConfig, filterConfig },
      };

      const res = await fetch("/api/strategies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

      // Refresh the strategies list in the store
      const listRes = await fetch("/api/strategies");
      if (listRes.ok) {
        const listData = await listRes.json();
        if (listData.strategies) setStrategies(listData.strategies);
      }

      // Select the new strategy
      selectStrategy(strategyId);

      toast({
        title: "Strategy built + saved",
        description: `"${strategyName}" is now in the strategy dropdown. Go to Backtest to run it.`,
      });

      // Navigate to the Backtest tab
      onNavigate?.("backtest");
    } catch (e: unknown) {
      toast({ title: "Build failed", description: e instanceof Error ? e.message : "Unknown error", variant: "destructive" });
    } finally {
      setGenerating(false);
    }
  };

  const canProceed = () => {
    switch (step) {
      case 0: return entryRules.length > 0 && strategyName.trim().length > 0;
      case 1: return true; // exit config always has defaults
      case 2: return sizingConfig.riskPerTradePct > 0;
      case 3: return true; // filters are optional
      case 4: return true;
      default: return false;
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="font-serif text-2xl font-semibold text-foreground">Strategy Builder</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Compose a strategy from 4 components: Entry, Exit, Sizing, Filters. Based on the handbook's "anatomy of a strategy" — every systematic strategy has these 4 pieces.
        </p>
      </div>

      {/* Strategy name + description */}
      <div className="rounded-lg border border-[var(--rule)] bg-[var(--paper)] p-4 space-y-3">
        <div>
          <label className="pepy-label block mb-1.5">Strategy name *</label>
          <input
            type="text"
            value={strategyName}
            onChange={(e) => setStrategyName(e.target.value)}
            placeholder="e.g. London Breakout with ATR Filter"
            className="w-full h-10 px-3 rounded-md border border-[var(--rule)] bg-[var(--paper)] text-sm focus:outline-none focus:border-[var(--stem)]"
          />
        </div>
        <div>
          <label className="pepy-label block mb-1.5">Description (optional)</label>
          <textarea
            value={strategyDescription}
            onChange={(e) => setStrategyDescription(e.target.value)}
            placeholder="What market behavior does this strategy exploit? Why should it work?"
            className="w-full min-h-[60px] px-3 py-2 rounded-md border border-[var(--rule)] bg-[var(--paper)] text-sm focus:outline-none focus:border-[var(--stem)]"
          />
        </div>
      </div>

      {/* Step indicator */}
      <div className="flex items-center gap-2">
        {STEPS.map((s) => {
          const Icon = s.icon;
          const isActive = step === s.id;
          const isDone = step > s.id;
          return (
            <button
              key={s.id}
              onClick={() => setStep(s.id as WizardStep)}
              className={cn(
                "flex items-center gap-2 px-3 py-2 rounded-md border text-xs font-medium transition-colors",
                isActive
                  ? "border-[var(--stem)] bg-[var(--green-soft)] text-[var(--stem)]"
                  : isDone
                  ? "border-[var(--stem)]/30 text-[var(--stem)]"
                  : "border-[var(--rule)] text-muted-foreground hover:text-foreground"
              )}
            >
              <Icon size={14} />
              <span>{s.label}</span>
              {isDone && <Check size={12} />}
            </button>
          );
        })}
      </div>

      {/* Step content */}
      <div className="rounded-lg border border-[var(--rule)] bg-[var(--paper)] p-5 min-h-[300px]">
        {step === 0 && (
          <EntryStep
            rules={entryRules}
            onAdd={addEntryRule}
            onRemove={removeEntryRule}
            onUpdate={updateEntryRule}
          />
        )}
        {step === 1 && (
          <ExitStep config={exitConfig} onChange={setExitConfig} />
        )}
        {step === 2 && (
          <SizingStep config={sizingConfig} onChange={setSizingConfig} />
        )}
        {step === 3 && (
          <FilterStep config={filterConfig} onChange={setFilterConfig} />
        )}
        {step === 4 && (
          <GenerateStep
            strategyName={strategyName}
            entryRules={entryRules}
            exitConfig={exitConfig}
            sizingConfig={sizingConfig}
            filterConfig={filterConfig}
            generating={generating}
            onGenerate={handleGenerate}
          />
        )}
      </div>

      {/* Navigation */}
      <div className="flex items-center justify-between">
        <button
          onClick={() => setStep((s) => Math.max(0, s - 1) as WizardStep)}
          disabled={step === 0}
          className={cn("pepy-btn-ghost", step === 0 && "opacity-40 cursor-not-allowed")}
          style={{ height: "2.25rem" }}
        >
          <ArrowLeft size={14} />
          Back
        </button>

        {step < 4 ? (
          <button
            onClick={() => setStep((s) => Math.min(4, s + 1) as WizardStep)}
            disabled={!canProceed()}
            className={cn("pepy-btn-primary", !canProceed() && "opacity-40 cursor-not-allowed")}
            style={{ height: "2.25rem" }}
          >
            Next
            <ArrowRight size={14} />
          </button>
        ) : (
          <button
            onClick={handleGenerate}
            disabled={generating || !canProceed()}
            className={cn("pepy-btn-primary", (generating || !canProceed()) && "opacity-60 cursor-not-allowed")}
            style={{ height: "2.25rem" }}
          >
            {generating ? <Loader2 size={14} className="animate-spin" /> : <Zap size={14} />}
            {generating ? "Building..." : "Build + Save Strategy"}
          </button>
        )}
      </div>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════
// Step 1: Entry Rules
// ════════════════════════════════════════════════════════════════════════

function EntryStep({ rules, onAdd, onRemove, onUpdate }: {
  rules: EntryRule[];
  onAdd: () => void;
  onRemove: (id: string) => void;
  onUpdate: (id: string, updates: Partial<EntryRule>) => void;
}) {
  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-serif text-lg font-semibold flex items-center gap-2">
          <TrendingUp size={18} className="text-[var(--stem)]" />
          Entry Rules
        </h2>
        <p className="text-xs text-muted-foreground mt-1">
          Define when the strategy should open a position. An entry rule = indicator + condition + threshold + direction. You can combine multiple rules (all must be true simultaneously).
        </p>
      </div>

      {rules.map((rule, i) => {
        const ind = INDICATORS.find((x) => x.id === rule.indicator);
        return (
          <div key={rule.id} className="rounded-md border border-[var(--rule)]/60 bg-[var(--paper-2)]/30 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="pepy-label">Rule {i + 1}</span>
              {rules.length > 1 && (
                <button onClick={() => onRemove(rule.id)} className="text-muted-foreground hover:text-[var(--loss)]">
                  <X size={14} />
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              {/* Indicator */}
              <div>
                <label className="pepy-label block mb-1">Indicator</label>
                <select
                  value={rule.indicator}
                  onChange={(e) => {
                    const newInd = INDICATORS.find((x) => x.id === e.target.value)!;
                    onUpdate(rule.id, {
                      indicator: e.target.value,
                      period: newInd.defaultPeriod,
                      threshold: newInd.defaultThreshold,
                    });
                  }}
                  className="w-full h-9 px-2 rounded-md border border-[var(--rule)] bg-[var(--paper)] text-xs font-mono focus:outline-none focus:border-[var(--stem)]"
                >
                  {INDICATORS.map((x) => (
                    <option key={x.id} value={x.id}>{x.id}</option>
                  ))}
                </select>
              </div>

              {/* Period */}
              <div>
                <label className="pepy-label block mb-1">Period</label>
                <input
                  type="number"
                  value={rule.period}
                  onChange={(e) => onUpdate(rule.id, { period: parseInt(e.target.value) || 14 })}
                  className="w-full h-9 px-2 rounded-md border border-[var(--rule)] bg-[var(--paper)] text-xs font-mono focus:outline-none focus:border-[var(--stem)]"
                />
              </div>

              {/* Condition */}
              <div>
                <label className="pepy-label block mb-1">Condition</label>
                <select
                  value={rule.condition}
                  onChange={(e) => onUpdate(rule.id, { condition: e.target.value })}
                  className="w-full h-9 px-2 rounded-md border border-[var(--rule)] bg-[var(--paper)] text-xs font-mono focus:outline-none focus:border-[var(--stem)]"
                >
                  {CONDITIONS.map((c) => (
                    <option key={c.id} value={c.id}>{c.label}</option>
                  ))}
                </select>
              </div>

              {/* Threshold */}
              <div>
                <label className="pepy-label block mb-1">Threshold</label>
                <input
                  type="number"
                  value={rule.threshold}
                  onChange={(e) => onUpdate(rule.id, { threshold: parseFloat(e.target.value) || 0 })}
                  className="w-full h-9 px-2 rounded-md border border-[var(--rule)] bg-[var(--paper)] text-xs font-mono focus:outline-none focus:border-[var(--stem)]"
                />
              </div>

              {/* Direction */}
              <div>
                <label className="pepy-label block mb-1">Direction</label>
                <select
                  value={rule.direction}
                  onChange={(e) => onUpdate(rule.id, { direction: e.target.value as "LONG" | "SHORT" })}
                  className={cn(
                    "w-full h-9 px-2 rounded-md border text-xs font-mono font-semibold focus:outline-none focus:border-[var(--stem)]",
                    rule.direction === "LONG"
                      ? "border-[var(--stem)] bg-[var(--green-soft)] text-[var(--stem)]"
                      : "border-[var(--loss)] bg-[var(--red-soft)] text-[var(--loss)]"
                  )}
                >
                  <option value="LONG">LONG</option>
                  <option value="SHORT">SHORT</option>
                </select>
              </div>
            </div>

            {/* Human-readable summary */}
            <div className="text-xs text-muted-foreground font-serif italic">
              → {ind?.label}: {rule.indicator}({rule.period}) {rule.condition.replace(/_/g, " ")} {rule.threshold} → {rule.direction}
            </div>
          </div>
        );
      })}

      <button onClick={onAdd} className="pepy-btn-outline" style={{ height: "2rem", fontSize: 12 }}>
        <Plus size={12} />
        Add another entry rule
      </button>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════
// Step 2: Exit Rules
// ════════════════════════════════════════════════════════════════════════

function ExitStep({ config, onChange }: { config: ExitConfig; onChange: (c: ExitConfig) => void }) {
  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-serif text-lg font-semibold flex items-center gap-2">
          <Target size={18} className="text-[var(--stem)]" />
          Exit Rules
        </h2>
        <p className="text-xs text-muted-foreground mt-1">
          When to close a position. The exit has to match the entry's logic — a trend follower with a tight stop will get shaken out before the trend develops.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Stop loss */}
        <div className="rounded-md border border-[var(--rule)]/60 bg-[var(--paper-2)]/30 p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Shield size={14} className="text-[var(--loss)]" />
            <span className="pepy-label">Stop Loss</span>
          </div>
          <select
            value={config.stopLossType}
            onChange={(e) => onChange({ ...config, stopLossType: e.target.value as ExitConfig["stopLossType"] })}
            className="w-full h-9 px-2 rounded-md border border-[var(--rule)] bg-[var(--paper)] text-xs font-mono focus:outline-none focus:border-[var(--stem)]"
          >
            <option value="none">None</option>
            <option value="fixed_pct">Fixed %</option>
            <option value="atr_based">ATR-based (multiplier)</option>
          </select>
          {config.stopLossType !== "none" && (
            <div>
              <label className="pepy-label block mb-1">
                {config.stopLossType === "fixed_pct" ? "Stop loss %" : "ATR multiplier"}
              </label>
              <input
                type="number"
                value={config.stopLossValue}
                onChange={(e) => onChange({ ...config, stopLossValue: parseFloat(e.target.value) || 0 })}
                className="w-full h-9 px-2 rounded-md border border-[var(--rule)] bg-[var(--paper)] text-xs font-mono focus:outline-none focus:border-[var(--stem)]"
              />
            </div>
          )}
        </div>

        {/* Take profit */}
        <div className="rounded-md border border-[var(--rule)]/60 bg-[var(--paper-2)]/30 p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Target size={14} className="text-[var(--stem)]" />
            <span className="pepy-label">Take Profit</span>
          </div>
          <select
            value={config.takeProfitType}
            onChange={(e) => onChange({ ...config, takeProfitType: e.target.value as ExitConfig["takeProfitType"] })}
            className="w-full h-9 px-2 rounded-md border border-[var(--rule)] bg-[var(--paper)] text-xs font-mono focus:outline-none focus:border-[var(--stem)]"
          >
            <option value="none">None</option>
            <option value="fixed_rr">Fixed R:R ratio</option>
            <option value="fixed_pct">Fixed %</option>
          </select>
          {config.takeProfitType !== "none" && (
            <div>
              <label className="pepy-label block mb-1">
                {config.takeProfitType === "fixed_rr" ? "Reward : Risk ratio" : "Take profit %"}
              </label>
              <input
                type="number"
                value={config.takeProfitValue}
                onChange={(e) => onChange({ ...config, takeProfitValue: parseFloat(e.target.value) || 0 })}
                className="w-full h-9 px-2 rounded-md border border-[var(--rule)] bg-[var(--paper)] text-xs font-mono focus:outline-none focus:border-[var(--stem)]"
              />
            </div>
          )}
        </div>

        {/* Time exit */}
        <div className="rounded-md border border-[var(--rule)]/60 bg-[var(--paper-2)]/30 p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Clock size={14} className="text-[var(--copper)]" />
            <span className="pepy-label">Time Exit</span>
          </div>
          <div>
            <label className="pepy-label block mb-1">Close after N bars (0 = disabled)</label>
            <input
              type="number"
              value={config.timeExitBars}
              onChange={(e) => onChange({ ...config, timeExitBars: parseInt(e.target.value) || 0 })}
              className="w-full h-9 px-2 rounded-md border border-[var(--rule)] bg-[var(--paper)] text-xs font-mono focus:outline-none focus:border-[var(--stem)]"
            />
          </div>
        </div>
      </div>

      {/* Summary */}
      <div className="text-xs text-muted-foreground font-serif italic pt-2">
        → {config.stopLossType === "none" ? "No stop loss" : `Stop: ${config.stopLossValue}${config.stopLossType === "fixed_pct" ? "%" : "x ATR"}`}
        {" · "}
        {config.takeProfitType === "none" ? "No take profit" : `Target: ${config.takeProfitValue}${config.takeProfitType === "fixed_rr" ? "R:R" : "%"}`}
        {config.timeExitBars > 0 ? ` · Close after ${config.timeExitBars} bars` : ""}
      </div>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════
// Step 3: Position Sizing
// ════════════════════════════════════════════════════════════════════════

function SizingStep({ config, onChange }: { config: SizingConfig; onChange: (c: SizingConfig) => void }) {
  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-serif text-lg font-semibold flex items-center gap-2">
          <DollarSign size={18} className="text-[var(--stem)]" />
          Position Sizing
        </h2>
        <p className="text-xs text-muted-foreground mt-1">
          How much capital to risk per trade. This is the component that controls whether a losing streak dents your account or destroys it.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Method */}
        <div className="rounded-md border border-[var(--rule)]/60 bg-[var(--paper-2)]/30 p-4 space-y-3">
          <span className="pepy-label">Sizing Method</span>
          <select
            value={config.method}
            onChange={(e) => onChange({ ...config, method: e.target.value as SizingConfig["method"] })}
            className="w-full h-9 px-2 rounded-md border border-[var(--rule)] bg-[var(--paper)] text-xs font-mono focus:outline-none focus:border-[var(--stem)]"
          >
            <option value="fixed_fractional">Fixed Fractional (risk X% of equity)</option>
            <option value="volatility_adjusted">Volatility-Adjusted (ATR-based)</option>
          </select>
          <p className="text-[10px] text-muted-foreground font-serif italic">
            {config.method === "fixed_fractional"
              ? "Risk a fixed % of your account on each trade. If you risk 1% per trade and have 10 consecutive losers, you've lost ~9.6%."
              : "Size each position based on the instrument's recent ATR. When volatility rises, position sizes shrink automatically."}
          </p>
        </div>

        {/* Risk per trade */}
        <div className="rounded-md border border-[var(--rule)]/60 bg-[var(--paper-2)]/30 p-4 space-y-3">
          <span className="pepy-label">Risk Per Trade (%)</span>
          <input
            type="number"
            value={config.riskPerTradePct}
            onChange={(e) => onChange({ ...config, riskPerTradePct: parseFloat(e.target.value) || 1 })}
            min={0.1}
            max={10}
            step={0.1}
            className="w-full h-9 px-2 rounded-md border border-[var(--rule)] bg-[var(--paper)] text-sm font-mono focus:outline-none focus:border-[var(--stem)]"
          />
          <div className="text-[10px] text-muted-foreground font-mono">
            1% = safe · 2% = standard · 5% = aggressive
          </div>
        </div>

        {/* Max position */}
        <div className="rounded-md border border-[var(--rule)]/60 bg-[var(--paper-2)]/30 p-4 space-y-3">
          <span className="pepy-label">Max Position Size (%)</span>
          <input
            type="number"
            value={config.maxPositionPct}
            onChange={(e) => onChange({ ...config, maxPositionPct: parseFloat(e.target.value) || 10 })}
            min={1}
            max={100}
            step={1}
            className="w-full h-9 px-2 rounded-md border border-[var(--rule)] bg-[var(--paper)] text-sm font-mono focus:outline-none focus:border-[var(--stem)]"
          />
          <div className="text-[10px] text-muted-foreground font-mono">
            Cap on how much of your equity goes into a single trade
          </div>
        </div>
      </div>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════
// Step 4: Filters
// ════════════════════════════════════════════════════════════════════════

function FilterStep({ config, onChange }: { config: FilterConfig; onChange: (c: FilterConfig) => void }) {
  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-serif text-lg font-semibold flex items-center gap-2">
          <Filter size={18} className="text-[var(--stem)]" />
          Filters
        </h2>
        <p className="text-xs text-muted-foreground mt-1">
          Conditions that must be true BEFORE the strategy is allowed to take a trade. The entry signal fires, but the filter says "not now." Filters are where most of the edge lives.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Trend filter */}
        <div className="rounded-md border border-[var(--rule)]/60 bg-[var(--paper-2)]/30 p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Activity size={14} className="text-[var(--stem)]" />
            <span className="pepy-label">Trend Filter</span>
          </div>
          <select
            value={config.trendFilter}
            onChange={(e) => onChange({ ...config, trendFilter: e.target.value as FilterConfig["trendFilter"] })}
            className="w-full h-9 px-2 rounded-md border border-[var(--rule)] bg-[var(--paper)] text-xs font-mono focus:outline-none focus:border-[var(--stem)]"
          >
            <option value="none">None</option>
            <option value="above_200ma">Only trade when price {">"} 200-MA</option>
            <option value="below_200ma">Only trade when price {"<"} 200-MA</option>
            <option value="above_50ma">Only trade when price {">"} 50-MA</option>
          </select>
          <p className="text-[10px] text-muted-foreground font-serif italic">
            {config.trendFilter === "none" ? "No trend filter — trades in all conditions" : `Filters out counter-trend entries`}
          </p>
        </div>

        {/* Volatility filter */}
        <div className="rounded-md border border-[var(--rule)]/60 bg-[var(--paper-2)]/30 p-4 space-y-3">
          <div className="flex items-center gap-2">
            <AlertCircle size={14} className="text-[var(--copper)]" />
            <span className="pepy-label">Volatility Filter</span>
          </div>
          <select
            value={config.volatilityFilter}
            onChange={(e) => onChange({ ...config, volatilityFilter: e.target.value as FilterConfig["volatilityFilter"] })}
            className="w-full h-9 px-2 rounded-md border border-[var(--rule)] bg-[var(--paper)] text-xs font-mono focus:outline-none focus:border-[var(--stem)]"
          >
            <option value="none">None</option>
            <option value="atr_above">Only trade when ATR {">"} threshold</option>
            <option value="atr_below">Only trade when ATR {"<"} threshold</option>
          </select>
          {config.volatilityFilter !== "none" && (
            <input
              type="number"
              value={config.volatilityThreshold}
              onChange={(e) => onChange({ ...config, volatilityThreshold: parseFloat(e.target.value) || 0 })}
              placeholder="ATR threshold"
              className="w-full h-9 px-2 rounded-md border border-[var(--rule)] bg-[var(--paper)] text-xs font-mono focus:outline-none focus:border-[var(--stem)]"
            />
          )}
        </div>

        {/* Session filter */}
        <div className="rounded-md border border-[var(--rule)]/60 bg-[var(--paper-2)]/30 p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Clock size={14} className="text-[var(--stem)]" />
            <span className="pepy-label">Session Filter</span>
          </div>
          <select
            value={config.sessionFilter}
            onChange={(e) => onChange({ ...config, sessionFilter: e.target.value as FilterConfig["sessionFilter"] })}
            className="w-full h-9 px-2 rounded-md border border-[var(--rule)] bg-[var(--paper)] text-xs font-mono focus:outline-none focus:border-[var(--stem)]"
          >
            <option value="none">None (trade all sessions)</option>
            <option value="london">London session only (07:00-16:00 UTC)</option>
            <option value="ny">New York session only (12:00-21:00 UTC)</option>
            <option value="asian">Asian session only (23:00-08:00 UTC)</option>
            <option value="london_ny">London + NY overlap (12:00-16:00 UTC)</option>
          </select>
        </div>
      </div>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════
// Step 5: Generate
// ════════════════════════════════════════════════════════════════════════

function GenerateStep({ strategyName, entryRules, exitConfig, sizingConfig, filterConfig, generating, onGenerate }: {
  strategyName: string;
  entryRules: EntryRule[];
  exitConfig: ExitConfig;
  sizingConfig: SizingConfig;
  filterConfig: FilterConfig;
  generating: boolean;
  onGenerate: () => void;
}) {
  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-serif text-lg font-semibold flex items-center gap-2">
          <Zap size={18} className="text-[var(--stem)]" />
          Review + Generate
        </h2>
        <p className="text-xs text-muted-foreground mt-1">
          Review your strategy's 4 components, then click "Build + Save" to register it. It will appear in the strategy dropdown on the Backtest tab.
        </p>
      </div>

      {/* Summary card */}
      <div className="rounded-md border border-[var(--stem)]/30 bg-[var(--green-soft)]/10 p-4 space-y-3">
        <div className="font-serif font-semibold text-base">{strategyName || "(unnamed strategy)"}</div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          {/* Entry */}
          <div>
            <div className="pepy-label mb-1 flex items-center gap-1"><TrendingUp size={11} /> Entry</div>
            <div className="space-y-1">
              {entryRules.map((r, i) => (
                <div key={r.id} className="font-mono text-[11px]">
                  {i + 1}. {r.indicator}({r.period}) {r.condition.replace(/_/g, " ")} {r.threshold} → {r.direction}
                </div>
              ))}
            </div>
          </div>

          {/* Exit */}
          <div>
            <div className="pepy-label mb-1 flex items-center gap-1"><Target size={11} /> Exit</div>
            <div className="font-mono text-[11px] space-y-0.5">
              <div>Stop: {exitConfig.stopLossType === "none" ? "none" : `${exitConfig.stopLossValue}${exitConfig.stopLossType === "fixed_pct" ? "%" : "x ATR"}`}</div>
              <div>Target: {exitConfig.takeProfitType === "none" ? "none" : `${exitConfig.takeProfitValue}${exitConfig.takeProfitType === "fixed_rr" ? " R:R" : "%"}`}</div>
              <div>Time exit: {exitConfig.timeExitBars > 0 ? `${exitConfig.timeExitBars} bars` : "none"}</div>
            </div>
          </div>

          {/* Sizing */}
          <div>
            <div className="pepy-label mb-1 flex items-center gap-1"><DollarSign size={11} /> Sizing</div>
            <div className="font-mono text-[11px]">
              {sizingConfig.method === "fixed_fractional" ? "Fixed fractional" : "Volatility-adjusted (ATR)"}
              <br />
              Risk: {sizingConfig.riskPerTradePct}% per trade · Max: {sizingConfig.maxPositionPct}% equity
            </div>
          </div>

          {/* Filters */}
          <div>
            <div className="pepy-label mb-1 flex items-center gap-1"><Filter size={11} /> Filters</div>
            <div className="font-mono text-[11px] space-y-0.5">
              <div>Trend: {filterConfig.trendFilter === "none" ? "none" : filterConfig.trendFilter.replace(/_/g, " ")}</div>
              <div>Volatility: {filterConfig.volatilityFilter === "none" ? "none" : `${filterConfig.volatilityFilter.replace(/_/g, " ")} ${filterConfig.volatilityThreshold}`}</div>
              <div>Session: {filterConfig.sessionFilter === "none" ? "none" : filterConfig.sessionFilter}</div>
            </div>
          </div>
        </div>
      </div>

      {/* Generate button */}
      <div className="flex justify-center pt-2">
        <button
          onClick={onGenerate}
          disabled={generating || !strategyName.trim()}
          className={cn("pepy-btn-primary", (generating || !strategyName.trim()) && "opacity-60 cursor-not-allowed")}
          style={{ height: "3rem", minWidth: "280px" }}
        >
          {generating ? <Loader2 size={16} className="animate-spin" /> : <Zap size={16} />}
          <span className="font-serif text-base">{generating ? "Building..." : "Build + Save Strategy"}</span>
        </button>
      </div>

      {!strategyName.trim() && (
        <p className="text-center text-xs text-[var(--loss)] font-serif">
          Give your strategy a name at the top before generating.
        </p>
      )}
    </div>
  );
}

export default StrategyBuilderPage;
