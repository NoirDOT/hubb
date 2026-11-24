"use client";

import { useState, useEffect } from "react";
import { ClipboardList, Check, ChevronDown, ChevronRight, AlertTriangle, RefreshCw, Ban } from "lucide-react";
import { PageHeader } from "@/components/edgelog/period-selector";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

// ─────────────────────────────────────────────────────────────────────────────
// DailySOPPage — Merged Range-Break System Daily Ops Card.
// Based on the user's actual system manual + Daily Ops Checklist.
// 8 sections: Morning Block → Pre-Trade Checklist → Entry Model → Risk Card →
// Management → Circuit Breakers → Evening Close → Never Do.
// ─────────────────────────────────────────────────────────────────────────────

interface CheckItem { id: string; label: string; checked: boolean }
interface Section {
  id: string;
  title: string;
  icon: string;
  items: CheckItem[];
}

const DEFAULT_SECTIONS: Section[] = [
  {
    id: "morning",
    title: "1 · Morning Block (30-60 min)",
    icon: "🌅",
    items: [
      { id: "m1", label: "Readiness: rate sleep / stress / clarity 1-5. Below 3 = rest day, charts stay closed", checked: false },
      { id: "m2", label: "H4 / Daily / Weekly structure: HH-HL = buys only, LL-LH = sells only. Never 1H/2H against H4", checked: false },
      { id: "m3", label: "Find the swing range: most recent impulsive, imbalance-rich break of a swing high/low range", checked: false },
      { id: "m4", label: "Place limit at 50% of the range (refine to 68.6% if unmitigated H1 extreme candle in band)", checked: false },
      { id: "m5", label: "Check economic calendar for red-folder news; set alerts; close charts and walk away", checked: false },
    ],
  },
  {
    id: "pretrade",
    title: "2 · Pre-Trade Checklist (all 10 = YES or no trade)",
    icon: "✅",
    items: [
      { id: "p1", label: "H4 trend aligned — weekly/daily agree with direction", checked: false },
      { id: "p2", label: "Valid swing-range break — impulsive, imbalance-rich", checked: false },
      { id: "p3", label: "Entry zone defined — 50% limit placed or refined to 68.6%", checked: false },
      { id: "p4", label: "Planned R:R ≥ 2.5R — to the opposing swing", checked: false },
      { id: "p5", label: "Stop ≤ 50 pips — just beyond the swing extreme, never widened", checked: false },
      { id: "p6", label: "Timing allowed — Asia or London entry (NY only via reversal exception, logged)", checked: false },
      { id: "p7", label: "News clear — no red-folder release directly ahead for the pairs involved", checked: false },
      { id: "p8", label: "Correlation clear — no open trade on same USD pair; total open risk < 3%", checked: false },
      { id: "p9", label: "Circuit breaker clear — < 2 losses this ISO week, < 4 this month", checked: false },
      { id: "p10", label: "Management pre-committed — set-and-forget: no BE, no trailing, no early-exit plans", checked: false },
    ],
  },
  {
    id: "entry",
    title: "3 · Entry Model at a Glance",
    icon: "🎯",
    items: [
      { id: "e1", label: "Direction — H4 trend sets the only tradeable side", checked: false },
      { id: "e2", label: "Range break — impulse breaks a swing range and leaves imbalance", checked: false },
      { id: "e3", label: "Entry — limit at 50% of the range; refine to 68.6% if H1 extreme candle sits there", checked: false },
      { id: "e4", label: "Decisional zone — only mid-range touched? Wait for M15/H1 BOS in H4 direction, enter on its pullback", checked: false },
      { id: "e5", label: "Reversal exception — first H4 trend flip that never returns to 50%: enter on H1/M15 BOS pullback", checked: false },
      { id: "e6", label: "Expiry — cancel pending limit after 48h or if H4 structure flips", checked: false },
    ],
  },
  {
    id: "risk",
    title: "4 · Risk Card",
    icon: "💳",
    items: [
      { id: "r1", label: "Risk per trade: 1% default (0.5-1.5% allowed); every loss = exactly -1R", checked: false },
      { id: "r2", label: "Min R:R: 2.5R — below that, skip (removes 16 of 26 losses)", checked: false },
      { id: "r3", label: "Max stop: 50 pips — stops over 60 were 1/7 for -3.7R", checked: false },
      { id: "r4", label: "Open risk: max ~3% total; never stack EURUSD + GBPUSD together", checked: false },
    ],
  },
  {
    id: "management",
    title: "5 · Management (2 × 10 min checks)",
    icon: "⏱️",
    items: [
      { id: "g1", label: "Set-and-forget. 24 of 43 winners pulled back through entry before 2R — BE early would have killed 76.9R", checked: false },
      { id: "g2", label: "Scheduled check-ins on open trades only. No chart-watching between checks", checked: false },
      { id: "g3", label: "Partial exit only as a fixed pre-declared rule (e.g. 50% off at 1R) — never improvised", checked: false },
    ],
  },
  {
    id: "breakers",
    title: "6 · Circuit Breakers",
    icon: "🔴",
    items: [
      { id: "b1", label: "2 losses / week → stop for the week, reset Monday", checked: false },
      { id: "b2", label: "4 losses / month → stop for the month; review journal + backtest", checked: false },
      { id: "b3", label: "+5% month profit lock → stop or risk house profit only", checked: false },
    ],
  },
  {
    id: "evening",
    title: "7 · Evening Close (20 min)",
    icon: "🌙",
    items: [
      { id: "v1", label: "Log every decision in the Forward Test Journal the same evening", checked: false },
      { id: "v2", label: "Journal the mind, not just the trade: hesitation, BE urges, early exits", checked: false },
      { id: "v3", label: "Set up tomorrow's limit orders and alerts before closing", checked: false },
    ],
  },
  {
    id: "never",
    title: "8 · Never Do",
    icon: "🚫",
    items: [
      { id: "n1", label: "No widening a stop to avoid a loss", checked: false },
      { id: "n2", label: "No moving to breakeven on a winner (let it run to target or stop)", checked: false },
      { id: "n3", label: "No closing a winner early because you're scared it'll reverse", checked: false },
      { id: "n4", label: "No taking a setup below 2.5R because 'it looks good'", checked: false },
      { id: "n5", label: "No trading through red-folder news", checked: false },
      { id: "n6", label: "No stacking EURUSD + GBPUSD at the same time", checked: false },
      { id: "n7", label: "No trading on a readiness score below 3", checked: false },
      { id: "n8", label: "No modifying rules inside a cold phase — the criterion is written, not felt", checked: false },
    ],
  },
];

const STORAGE_KEY = "edgelog-daily-sop-rangebreak";

export function DailySOPPage() {
  const [sections, setSections] = useState<Section[]>(DEFAULT_SECTIONS);
  const [expanded, setExpanded] = useState<string | null>("morning");
  const [readiness, setReadiness] = useState({ sleep: 3, stress: 3, clarity: 3 });
  const { toast } = useToast();

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const data = JSON.parse(saved);
        if (data.sections) setSections(data.sections);
        if (data.readiness) setReadiness(data.readiness);
      }
    } catch {}
  }, []);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ sections, readiness }));
  }, [sections, readiness]);

  function toggleItem(sectionId: string, itemId: string) {
    setSections(prev => prev.map(s =>
      s.id === sectionId
        ? { ...s, items: s.items.map(i => i.id === itemId ? { ...i, checked: !i.checked } : i) }
        : s
    ));
  }

  function resetAll() {
    if (!confirm("Reset all checklist items?")) return;
    setSections(DEFAULT_SECTIONS);
    setReadiness({ sleep: 3, stress: 3, clarity: 3 });
    localStorage.removeItem(STORAGE_KEY);
    toast({ title: "Checklist reset", duration: 2000 });
  }

  const totalItems = sections.reduce((s, sec) => s + sec.items.length, 0);
  const checkedItems = sections.reduce((s, sec) => s + sec.items.filter(i => i.checked).length, 0);
  const pretradeAllChecked = sections.find(s => s.id === "pretrade")?.items.every(i => i.checked);
  const avgReadiness = (readiness.sleep + readiness.stress + readiness.clarity) / 3;
  const progressPct = Math.round((checkedItems / totalItems) * 100);

  return (
    <div className="p-5 md:p-8 max-w-[900px] mx-auto">
      <PageHeader
        title="Daily Ops Card"
        subtitle="Merged Range-Break System · EURUSD · GBPUSD · AUDCHF · 1% risk · swing style"
        icon={<ClipboardList className="w-5 h-5" />}
        right={
          <div className="flex items-center gap-3">
            <span className="text-[11px] font-mono text-[var(--text-3)]">{checkedItems}/{totalItems} ({progressPct}%)</span>
            <Button onClick={resetAll} variant="outline" size="sm" className="border-[var(--rule)] text-[var(--text-3)]">
              <RefreshCw className="w-3 h-3 mr-1" /> Reset
            </Button>
          </div>
        }
      />

      {/* Readiness scorecard */}
      <div className="edgelog-card p-4 mb-4">
        <h3 className="text-sm font-semibold text-[var(--text-1)] mb-3">Readiness Scorecard</h3>
        <div className="grid grid-cols-3 gap-4">
          {([
            { key: "sleep", label: "Sleep" },
            { key: "stress", label: "Stress (low = good)" },
            { key: "clarity", label: "Clarity" },
          ] as const).map(({ key, label }) => (
            <div key={key}>
              <Label className="text-[11px] text-[var(--text-3)]">{label}: {readiness[key]}/5</Label>
              <input type="range" min="1" max="5" value={readiness[key]}
                onChange={e => setReadiness({ ...readiness, [key]: Number(e.target.value) })}
                className="w-full accent-[var(--green)] mt-1" />
            </div>
          ))}
        </div>
        <div className={cn("mt-3 p-2 text-center text-[12px] font-semibold",
          avgReadiness < 3 ? "bg-[var(--red-soft)] text-[var(--red)]" : "bg-[var(--green-soft)] text-[var(--green)]")}>
          {avgReadiness < 3
            ? "⚠ Readiness below 3 — mandatory rest day. Charts stay closed."
            : "✓ Readiness OK — cleared to trade."}
        </div>
      </div>

      {/* Pre-trade all-clear banner */}
      {pretradeAllChecked && (
        <div className="edgelog-card p-4 mb-4 border-l-2 border-l-[var(--green)] bg-[var(--green-soft)]">
          <div className="flex items-center gap-3">
            <Check className="w-5 h-5 text-[var(--green)]" />
            <div>
              <p className="text-sm font-semibold text-[var(--green)]">All 10 pre-trade checks passed — cleared to execute.</p>
              <p className="text-[11px] text-[var(--text-3)]">Set-and-forget. Let the trade play out to target or stop.</p>
            </div>
          </div>
        </div>
      )}

      {/* Sections */}
      <div className="space-y-3">
        {sections.map(section => {
          const sectionChecked = section.items.filter(i => i.checked).length;
          const sectionComplete = sectionChecked === section.items.length;
          const isExpanded = expanded === section.id;
          return (
            <div key={section.id} className="edgelog-card overflow-hidden">
              <button onClick={() => setExpanded(isExpanded ? null : section.id)}
                className="w-full flex items-center justify-between p-4 text-left hover:bg-[var(--bg-2)] transition-colors">
                <div className="flex items-center gap-3">
                  <span className="text-lg">{section.icon}</span>
                  <h3 className="text-sm font-semibold text-[var(--text-1)]">{section.title}</h3>
                </div>
                <div className="flex items-center gap-3">
                  {sectionComplete ? (
                    <span className="flex items-center gap-1 text-[10px] font-bold text-[var(--green)]">
                      <Check className="w-3 h-3" /> DONE
                    </span>
                  ) : (
                    <span className="text-[10px] font-mono text-[var(--text-3)]">{sectionChecked}/{section.items.length}</span>
                  )}
                  {isExpanded ? <ChevronDown className="w-4 h-4 text-[var(--text-3)]" /> : <ChevronRight className="w-4 h-4 text-[var(--text-3)]" />}
                </div>
              </button>
              {isExpanded && (
                <div className="px-4 pb-4 space-y-1 border-t border-[var(--rule)] pt-2">
                  {section.items.map(item => (
                    <label key={item.id} className="flex items-start gap-3 p-2 cursor-pointer hover:bg-[var(--bg-3)] transition-colors">
                      <span className={cn("flex h-5 w-5 items-center justify-center border mt-0.5 flex-shrink-0",
                        item.checked ? "border-[var(--green)] bg-[var(--green)]" : "border-[var(--text-3)]")}>
                        {item.checked && <Check className="w-3 h-3 text-[var(--paper)]" />}
                      </span>
                      <input type="checkbox" className="hidden" checked={item.checked} onChange={() => toggleItem(section.id, item.id)} />
                      <span className={cn("text-[12px] font-serif leading-relaxed flex-1",
                        item.checked ? "text-[var(--text-3)] line-through" : "text-[var(--text-1)]")}>
                        {item.label}
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* System stats summary */}
      <div className="edgelog-card p-4 mt-6">
        <h3 className="text-sm font-semibold text-[var(--text-1)] mb-3">System Evidence (2026 backtest)</h3>
        <div className="grid grid-cols-4 gap-3 text-center">
          <div><p className="text-[10px] text-[var(--text-3)] uppercase">Baseline WR</p><p className="text-[16px] font-bold font-serif text-[var(--text-1)]">62.3%</p></div>
          <div><p className="text-[10px] text-[var(--text-3)] uppercase">Merged WR</p><p className="text-[16px] font-bold font-serif text-[var(--green)]">82.6%</p></div>
          <div><p className="text-[10px] text-[var(--text-3)] uppercase">Expectancy</p><p className="text-[16px] font-bold font-serif text-[var(--green)]">3.18R</p></div>
          <div><p className="text-[10px] text-[var(--text-3)] uppercase">Max DD</p><p className="text-[16px] font-bold font-serif text-[var(--text-1)]">1R</p></div>
        </div>
        <p className="text-[10px] text-[var(--text-4)] mt-2 text-center italic">
          Hot and cold phases are normal. A month at 40-55% does not mean the edge is broken.
        </p>
      </div>
    </div>
  );
}

export default DailySOPPage;
