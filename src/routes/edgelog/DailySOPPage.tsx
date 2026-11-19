"use client";

import { useState, useEffect } from "react";
import { ClipboardList, Check, ChevronDown, ChevronRight, AlertTriangle, RefreshCw } from "lucide-react";
import { PageHeader } from "@/components/edgelog/period-selector";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// ─────────────────────────────────────────────────────────────────────────────
// DailySOPPage — JeaFx Daily System of Operation.
//
// Combines Module 9 (Step-by-Step Chart Markup Routine) + Module 10 (Pre-Trade
// Execution Checklist) into a guided daily flow. The trader works through each
// phase top-to-bottom: chart prep → zone mapping → liquidity → execution check.
// State persists to localStorage so a half-finished routine survives a refresh.
// ─────────────────────────────────────────────────────────────────────────────

interface CheckItem { id: string; label: string; checked: boolean; mandatory: boolean }
interface Phase {
  id: string;
  title: string;
  timeframe: string;
  icon: string;
  items: CheckItem[];
}

const DEFAULT_PHASES: Phase[] = [
  {
    id: "weekly",
    title: "Phase 1: Macro Narrative & Direction",
    timeframe: "Weekly Chart",
    icon: "🌍",
    items: [
      { id: "w1", label: "Switch to a line chart briefly to average out noise into clean structural waves", checked: false, mandatory: true },
      { id: "w2", label: "Mark major external swing highs and swing lows (BOS levels)", checked: false, mandatory: true },
      { id: "w3", label: "Determine macro bias: bullish (HH/HL), bearish (LL/LH), or consolidating", checked: false, mandatory: true },
      { id: "w4", label: "Do NOT mark minor internal candles or execution zones on the Weekly", checked: false, mandatory: false },
    ],
  },
  {
    id: "daily",
    title: "Phase 2: Swing Structure & Major Ranges",
    timeframe: "Daily Chart",
    icon: "📊",
    items: [
      { id: "d1", label: "Mark the active Daily swing leg (most recent validated HL→HH or LH→LL)", checked: false, mandatory: true },
      { id: "d2", label: "Identify major unmitigated Daily Supply or Demand zones (last base candle before impulsive BOS, wick-to-wick)", checked: false, mandatory: true },
      { id: "d3", label: "Label current range: Inefficient (open imbalances = price magnets) or Efficient (all zones mitigated, price glides through)", checked: false, mandatory: true },
    ],
  },
  {
    id: "4h",
    title: "Phase 3: Points of Interest & Liquidity Mapping",
    timeframe: "4-Hour Chart",
    icon: "🎯",
    items: [
      { id: "h1", label: "Refine Daily zones into crisp, unmitigated 4H POIs with clear adjacent imbalance", checked: false, mandatory: true },
      { id: "h2", label: "Mark Equal Highs (EQH) and Equal Lows (EQL) with liquidity lines", checked: false, mandatory: true },
      { id: "h3", label: "Mark obvious retail Trendline Liquidity resting near your zones", checked: false, mandatory: false },
      { id: "h4", label: "Mark Internal Range Liquidity (IRL) — minor swing highs/lows inside the active 4H leg", checked: false, mandatory: false },
      { id: "h5", label: "FILTER TRAPS: Delete/invalidate any S/D zone sitting directly below EQH (downtrend) or above EQL (uptrend)", checked: false, mandatory: true },
    ],
  },
  {
    id: "ltf",
    title: "Phase 4: Refinement & Execution Trigger",
    timeframe: "1H / 15M Charts",
    icon: "⚡",
    items: [
      { id: "l1", label: "Wait patiently for price to fill the imbalance and tap your 4H POI or sweep a mapped liquidity pool", checked: false, mandatory: true },
      { id: "l2", label: "Check momentum: price pulling back with SLOW, choppy, corrective candles? (not blasting through with massive opposing momentum)", checked: false, mandatory: true },
      { id: "l3", label: "Wait for internal Break of Structure (BOS) confirmed by CANDLE BODY CLOSE (not just a wick)", checked: false, mandatory: true },
      { id: "l4", label: "BOS realigns with your higher-timeframe direction", checked: false, mandatory: true },
      { id: "l5", label: "Enter on the pullback into the newly formed, unmitigated 1H/15M S&D zone", checked: false, mandatory: true },
      { id: "l6", label: "Stop-loss placed just beyond the structural extreme (where the idea is invalidated)", checked: false, mandatory: true },
      { id: "l7", label: "Minimum 1:3 R:R to logical target (external swing or HTF unfilled imbalance)", checked: false, mandatory: true },
    ],
  },
  {
    id: "news",
    title: "Phase 5: News & Risk Check (Pre-Entry Gate)",
    timeframe: "Before clicking",
    icon: "🛡️",
    items: [
      { id: "n1", label: "Checked today's high-impact economic calendar (CPI, NFP, central bank speeches)", checked: false, mandatory: true },
      { id: "n2", label: "No high-impact news within ±30 min of planned entry", checked: false, mandatory: true },
      { id: "n3", label: "Risk per trade is within your daily risk limit (default 1% per trade, max 3% daily)", checked: false, mandatory: true },
      { id: "n4", label: "Max trades today not exceeded", checked: false, mandatory: true },
      { id: "n5", label: "Emotional state check: calm, focused, not FOMO/revenge — would I take this same trade not knowing the outcome?", checked: false, mandatory: true },
    ],
  },
];

const STORAGE_KEY = "edgelog-daily-sop";

export function DailySOPPage() {
  const [phases, setPhases] = useState<Phase[]>(DEFAULT_PHASES);
  const [expandedPhase, setExpandedPhase] = useState<string | null>("weekly");
  const { toast } = useToast();

  // Load from localStorage on mount
  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const savedPhases = JSON.parse(saved);
        // Merge saved checked states with defaults (in case phases changed)
        const merged = DEFAULT_PHASES.map(p => {
          const saved = savedPhases.find((sp: Phase) => sp.id === p.id);
          if (!saved) return p;
          return {
            ...p,
            items: p.items.map(item => {
              const savedItem = saved.items.find((si: CheckItem) => si.id === item.id);
              return savedItem ? { ...item, checked: savedItem.checked } : item;
            }),
          };
        });
        setPhases(merged);
      }
    } catch {}
  }, []);

  // Save to localStorage on change
  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(phases));
  }, [phases]);

  function toggleItem(phaseId: string, itemId: string) {
    setPhases(prev => prev.map(p =>
      p.id === phaseId
        ? { ...p, items: p.items.map(i => i.id === itemId ? { ...i, checked: !i.checked } : i) }
        : p
    ));
  }

  function resetAll() {
    if (!confirm("Reset all checklist items? This clears today's progress.")) return;
    setPhases(DEFAULT_PHASES);
    localStorage.removeItem(STORAGE_KEY);
    toast({ title: "Checklist reset", duration: 2000 });
  }

  const totalItems = phases.reduce((s, p) => s + p.items.length, 0);
  const checkedItems = phases.reduce((s, p) => s + p.items.filter(i => i.checked).length, 0);
  const allMandatoryChecked = phases.every(p => p.items.filter(i => i.mandatory).every(i => i.checked));
  const progressPct = Math.round((checkedItems / totalItems) * 100);

  return (
    <div className="p-5 md:p-8 max-w-[900px] mx-auto">
      <PageHeader
        title="Daily System of Operation"
        subtitle="JeaFx methodology — work through each phase before every session."
        icon={<ClipboardList className="w-5 h-5" />}
        right={
          <div className="flex items-center gap-3">
            <span className="text-[11px] font-mono text-[var(--text-3)]">
              {checkedItems}/{totalItems} ({progressPct}%)
            </span>
            <Button onClick={resetAll} variant="outline" size="sm"
              className="border-[var(--rule)] text-[var(--text-3)]">
              <RefreshCw className="w-3 h-3 mr-1" /> Reset
            </Button>
          </div>
        }
      />

      {/* Progress bar */}
      <div className="h-1.5 bg-[var(--bg-3)] mb-6 overflow-hidden">
        <div className="h-full bg-[var(--green)] transition-all duration-300"
          style={{ width: `${progressPct}%` }} />
      </div>

      {/* All-clear banner */}
      {allMandatoryChecked && (
        <div className="edgelog-card p-4 mb-4 border-l-2 border-l-[var(--green)] bg-[var(--green-soft)]">
          <div className="flex items-center gap-3">
            <Check className="w-5 h-5 text-[var(--green)]" />
            <div>
              <p className="text-sm font-semibold text-[var(--green)]">All mandatory checks passed — you're cleared to trade.</p>
              <p className="text-[11px] text-[var(--text-3)]">Remember: process over outcomes. Execute the plan, let probability work.</p>
            </div>
          </div>
        </div>
      )}

      {/* Phases */}
      <div className="space-y-3">
        {phases.map(phase => {
          const phaseMandatory = phase.items.filter(i => i.mandatory);
          const phaseChecked = phaseMandatory.filter(i => i.checked).length;
          const phaseComplete = phaseChecked === phaseMandatory.length;
          const isExpanded = expandedPhase === phase.id;
          return (
            <div key={phase.id} className="edgelog-card overflow-hidden">
              {/* Phase header */}
              <button
                onClick={() => setExpandedPhase(isExpanded ? null : phase.id)}
                className="w-full flex items-center justify-between p-4 text-left hover:bg-[var(--bg-2)] transition-colors"
              >
                <div className="flex items-center gap-3">
                  <span className="text-lg">{phase.icon}</span>
                  <div>
                    <h3 className="text-sm font-semibold text-[var(--text-1)]">{phase.title}</h3>
                    <p className="text-[10px] text-[var(--text-3)] font-mono">{phase.timeframe}</p>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  {phaseComplete ? (
                    <span className="flex items-center gap-1 text-[10px] font-bold text-[var(--green)]">
                      <Check className="w-3 h-3" /> DONE
                    </span>
                  ) : (
                    <span className="text-[10px] font-mono text-[var(--text-3)]">
                      {phaseChecked}/{phaseMandatory.length}
                    </span>
                  )}
                  {isExpanded ? <ChevronDown className="w-4 h-4 text-[var(--text-3)]" /> : <ChevronRight className="w-4 h-4 text-[var(--text-3)]" />}
                </div>
              </button>

              {/* Phase items */}
              {isExpanded && (
                <div className="px-4 pb-4 space-y-1 border-t border-[var(--rule)] pt-2">
                  {phase.items.map(item => (
                    <label key={item.id}
                      className="flex items-start gap-3 p-2 cursor-pointer hover:bg-[var(--bg-3)] transition-colors">
                      <span className={cn(
                        "flex h-5 w-5 items-center justify-center border mt-0.5 flex-shrink-0 transition-colors",
                        item.checked
                          ? "border-[var(--green)] bg-[var(--green)]"
                          : item.mandatory
                          ? "border-[var(--text-3)]"
                          : "border-[var(--rule)]"
                      )}>
                        {item.checked && <Check className="w-3 h-3 text-[var(--paper)]" />}
                      </span>
                      <input type="checkbox" className="hidden"
                        checked={item.checked}
                        onChange={() => toggleItem(phase.id, item.id)} />
                      <span className={cn(
                        "text-[12px] font-serif leading-relaxed flex-1",
                        item.checked ? "text-[var(--text-3)] line-through" : "text-[var(--text-1)]"
                      )}>
                        {item.label}
                        {!item.mandatory && (
                          <span className="ml-2 text-[9px] text-[var(--text-4)] uppercase tracking-wider">optional</span>
                        )}
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Warning if not all mandatory checked */}
      {!allMandatoryChecked && (
        <div className="edgelog-card p-4 mt-4 border-l-2 border-l-[var(--gold)] bg-[var(--gold-soft)]">
          <div className="flex items-center gap-3">
            <AlertTriangle className="w-4 h-4 text-[var(--gold)]" />
            <p className="text-[11px] text-[var(--text-2)]">
              Do not enter a trade until all mandatory items are checked. If any check fails, pass on the trade — there will be another setup.
            </p>
          </div>
        </div>
      )}

      {/* Methodology summary */}
      <div className="edgelog-card p-4 mt-6">
        <h3 className="text-sm font-semibold text-[var(--text-1)] mb-3">The methodology in 5 lines</h3>
        <ol className="space-y-2 text-[12px] font-serif text-[var(--text-2)]">
          <li><strong>1.</strong> The market is an auction — price moves because of shifts in willingness to transact, not "more buyers than sellers."</li>
          <li><strong>2.</strong> Trade only with the HTF trend (HH/HL or LL/LH). In consolidation, only trade liquidity sweeps at range extremes.</li>
          <li><strong>3.</strong> Enter only at fresh (one-tap) Supply/Demand zones with an adjacent unfilled imbalance.</li>
          <li><strong>4.</strong> Wait for a liquidity sweep to fuel the move, then confirm with a lower-timeframe BOS (body close, not wick).</li>
          <li><strong>5.</strong> Enter on the pullback into the newly formed LTF zone. Stop beyond structure. Target the external swing or HTF imbalance. Minimum 1:3 R:R.</li>
        </ol>
      </div>
    </div>
  );
}

export default DailySOPPage;
