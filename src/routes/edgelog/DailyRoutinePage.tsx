"use client";

import { useState, useEffect, useCallback } from "react";
import { Sunrise, Check, ChevronDown, ChevronRight, RefreshCw, Calculator, TrendingUp, TrendingDown, Minus, Newspaper, Target, ShieldCheck, Ban } from "lucide-react";
import { PageHeader } from "@/components/edgelog/period-selector";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { PositionSizeCalculator } from "@/components/edgelog/position-size-calculator";
import { cn } from "@/lib/utils";
import sheetStats from "@/data/strategy-stats.json";

// ─────────────────────────────────────────────────────────────────────────────
// DailyRoutinePage — merged Pre-Market + Daily SOP into one page.
// Flow: Readiness → Morning Checklist → Bias & Levels → News → Risk → Calc
// ─────────────────────────────────────────────────────────────────────────────

const SESSIONS = ["London", "New York", "Asia", "Sydney"];
const PAIRS = ["EURUSD", "GBPUSD", "AUDCHF", "XAUUSD"];

const MORNING_CHECKS = [
  "Readiness: rate sleep / stress / clarity 1-5. Below 3 = rest day, charts stay closed",
  "H4 / Daily / Weekly structure: HH-HL = buys only, LL-LH = sells only. Never 1H/2H against H4",
  "Find the swing range: most recent impulsive, imbalance-rich break of a swing high/low range",
  "Place limit at 50% of the range (refine to 68.6% if unmitigated H1 extreme candle in band)",
  "Check economic calendar for red-folder news; set alerts; close charts and walk away",
];

const PRETRADE_CHECKS = [
  "H4 trend aligned — weekly/daily agree with direction",
  "Valid swing-range break — impulsive, imbalance-rich",
  "Entry zone defined — 50% limit placed or refined to 68.6%",
  "Planned R:R ≥ 2.5R — to the opposing swing",
  "Stop ≤ 50 pips — just beyond the swing extreme, never widened",
  "Timing allowed — Asia or London entry (NY only via reversal exception, logged)",
  "News clear — no red-folder release directly ahead for the pairs involved",
  "Correlation clear — no open trade on same USD pair; total open risk < 3%",
  "Circuit breaker clear — < 2 losses this ISO week, < 4 this month",
  "Management pre-committed — set-and-forget: no BE, no trailing, no early-exit plans",
];

// Pre-release checklist (post 2): write these five things before a data
// release. If you cannot write them, you are not ready for the number.
const PRE_RELEASE_CHECKS = [
  "Forecast written — what number do you expect?",
  "Priced in written — what is already in the price?",
  "Path-changer written — the one number that would change the Fed's next move",
  "Dollar lean written — is the dollar strong or weak into the print?",
  "Level written — the price level that matters if it moves",
];

const NEVER_DO = [
  "No widening a stop to avoid a loss",
  "No moving to breakeven on a winner (let it run to target or stop)",
  "No closing a winner early because you're scared it'll reverse",
  "No taking a setup below 2.5R because 'it looks good'",
  "No trading through red-folder news",
  "No stacking EURUSD + GBPUSD at the same time",
  "No trading on a readiness score below 3",
  "No modifying rules inside a cold phase — the criterion is written, not felt",
];

const STORAGE_KEY = "edgelog-daily-routine";

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function impactOf(item: any): string {
  return String(item?.impact ?? item?.importance ?? "").toLowerCase();
}

function readyScoreOf(sleep: number, stress: number, clarity: number): number {
  const calm = 6 - stress;
  return Math.round(((sleep + calm + clarity) / 15) * 5);
}

export function DailyRoutinePage() {
  const storageKey = `${STORAGE_KEY}-${todayKey()}`;
  const [readiness, setReadiness] = useState({ sleep: 3, stress: 3, clarity: 3 });
  const [checks, setChecks] = useState<Record<string, boolean>>({});
  const [expanded, setExpanded] = useState<string | null>(null);
  const [activePairs, setActivePairs] = useState<string[]>(["EURUSD", "GBPUSD"]);
  const [bias, setBias] = useState<Record<string, string>>({});
  const [levels, setLevels] = useState<Record<string, { buySide: string; sellSide: string }>>({});
  const [news, setNews] = useState<any[]>([]);
  const [session, setSession] = useState("London");
  const [maxTrades, setMaxTrades] = useState(3);
  const [riskPerTrade, setRiskPerTrade] = useState(1.0);
  const [maxDailyRisk, setMaxDailyRisk] = useState(3.0);
  const [gamePlan, setGamePlan] = useState("");
  const [saving, setSaving] = useState(false);
  const { toast } = useToast();

  useEffect(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const d = JSON.parse(saved);
        if (d.readiness) setReadiness(d.readiness);
        if (d.checks) setChecks(d.checks);
        if (d.activePairs) setActivePairs(d.activePairs);
        if (d.bias) setBias(d.bias);
        if (d.levels) setLevels(d.levels);
        if (d.session) setSession(d.session);
        if (d.gamePlan) setGamePlan(d.gamePlan);
        if (typeof d.maxTrades === "number") setMaxTrades(d.maxTrades);
        if (typeof d.riskPerTrade === "number") setRiskPerTrade(d.riskPerTrade);
        if (typeof d.maxDailyRisk === "number") setMaxDailyRisk(d.maxDailyRisk);
      }
    } catch {}
    // Fetch today's high-impact news from Quant Macro
    fetch("/api/quant-macro/macro-data").then(r => r.json()).then(d => {
      if (d?.calendar) {
        const hi = (d.calendar as any[]).filter(c => {
          const imp = impactOf(c);
          return imp === "high" || imp === "medium";
        });
        setNews(hi.slice(0, 8));
      }
    }).catch(() => {});
  }, [storageKey]);

  useEffect(() => {
    localStorage.setItem(storageKey, JSON.stringify({ readiness, checks, activePairs, bias, levels, session, gamePlan, maxTrades, riskPerTrade, maxDailyRisk }));
  }, [storageKey, readiness, checks, activePairs, bias, levels, session, gamePlan, maxTrades, riskPerTrade, maxDailyRisk]);

  // Load today's saved routine from the database (pre-market row). A fresh
  // save wins; this only fills the page when it is opened. localStorage stays
  // the instant layer, the database is the durable copy.
  useEffect(() => {
    fetch("/api/edgelog/pre-market")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        const row = d?.routine;
        if (!row) return;
        try {
          if (row.biasJson) setBias(JSON.parse(row.biasJson));
          if (row.levelsJson) setLevels(JSON.parse(row.levelsJson));
          if (row.session) setSession(row.session);
          if (row.notes) setGamePlan(row.notes);
          if (typeof row.maxTrades === "number") setMaxTrades(row.maxTrades);
          if (typeof row.riskPerTrade === "number") setRiskPerTrade(row.riskPerTrade);
          if (typeof row.maxDailyRisk === "number") setMaxDailyRisk(row.maxDailyRisk);
          if (typeof row.readinessScore === "number") {
            setReadiness((prev) => {
              const hasLocal = !!localStorage.getItem(storageKey);
              if (hasLocal) return prev;
              return { sleep: row.readinessScore, stress: 3, clarity: row.readinessScore };
            });
          }
          if (row.checksJson) setChecks((prev) => ({ ...JSON.parse(row.checksJson), ...prev }));
          if (row.preReleaseJson) {
            const pr = JSON.parse(row.preReleaseJson);
            setChecks((prev) => ({ ...prev, ...Object.fromEntries(Object.entries(pr).map(([k, v]) => [k, !!v])) }));
          }
        } catch {}
      })
      .catch(() => {});
  }, []);

  const avgReadiness = (readiness.sleep + readiness.stress + readiness.clarity) / 3;
  const morningChecked = MORNING_CHECKS.filter((_, i) => checks[`m${i}`]).length;
  const pretradeChecked = PRETRADE_CHECKS.filter((_, i) => checks[`p${i}`]).length;
  const pretradeAllChecked = pretradeChecked === PRETRADE_CHECKS.length;
  const prereleaseChecked = PRE_RELEASE_CHECKS.filter((_, i) => checks[`r${i}`]).length;
  const prereleaseAllChecked = prereleaseChecked === PRE_RELEASE_CHECKS.length;

  function toggleCheck(key: string) {
    setChecks(prev => ({ ...prev, [key]: !prev[key] }));
  }
  function togglePair(pair: string) {
    setActivePairs(prev => prev.includes(pair) ? prev.filter(p => p !== pair) : [...prev, pair]);
  }
  function toggleBias(pair: string, b: string) {
    setBias(prev => ({ ...prev, [pair]: prev[pair] === b ? "neutral" : b }));
  }
  function setLevel(pair: string, side: "buySide" | "sellSide", val: string) {
    setLevels(prev => {
      const existing = prev[pair] || {};
      return { ...prev, [pair]: { ...existing, [side]: val } };
    });
  }

  async function saveRoutine() {
    setSaving(true);
    try {
      // Pre-release state (post 2): the five written items, as booleans.
      const preRelease = Object.fromEntries(
        PRE_RELEASE_CHECKS.map((_, i) => [`r${i}`, !!checks[`r${i}`]])
      );
      const res = await fetch("/api/edgelog/pre-market", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bias, levels, news, session, maxTrades, riskPerTrade, maxDailyRisk, notes: gamePlan,
          preRelease, checks, readiness,
          readinessScore: readyScoreOf(readiness.sleep, readiness.stress, readiness.clarity),
        }),
      });
      if (!res.ok) {
        toast({ title: "Not saved", description: `Server error (HTTP ${res.status})`, variant: "destructive", duration: 4000 });
        return;
      }
      toast({ title: "Daily routine saved", duration: 2500 });
      if (typeof window !== "undefined") window.dispatchEvent(new Event("routine-saved"));
    } catch (e) {
      toast({ title: "Not saved", description: e instanceof Error ? e.message : "Network error", variant: "destructive", duration: 4000 });
    } finally {
      setSaving(false);
    }
  }

  function resetChecks() {
    if (!confirm("Reset all checklist items?")) return;
    setChecks({});
    toast({ title: "Checklist reset", duration: 2000 });
  }

  return (
    <div className="p-5 md:p-8 max-w-[900px] mx-auto">
      <PageHeader
        title="Daily Routine"
        subtitle="Merged Range-Break System · EURUSD · GBPUSD · AUDCHF · 1% risk · swing style"
        icon={<Sunrise className="w-5 h-5" />}
        right={
          <div className="flex items-center gap-3">
            <span className="text-[11px] font-mono text-[var(--text-3)]">
              {Object.values(checks).filter(Boolean).length}/{MORNING_CHECKS.length + PRETRADE_CHECKS.length + PRE_RELEASE_CHECKS.length}
            </span>
            <Button onClick={resetChecks} variant="outline" size="sm" className="border-[var(--rule)] text-[var(--text-3)]">
              <RefreshCw className="w-3 h-3 mr-1" /> Reset
            </Button>
          </div>
        }
      />

      {/* Today, as the bot sees it: risk taken, loss taken, ready score, bias */}
      <TodayStrip />

      {/* Simple daily card: the whole routine at a glance. Detail stays in
          the collapsible sections below — open one only when you need it. */}
      <div className="edgelog-card p-4 mb-4">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <p className="text-sm font-semibold">Today in 30 seconds</p>
          <Button onClick={saveRoutine} disabled={saving} size="sm">
            {saving ? "Saving…" : "Save routine"}
          </Button>
        </div>
        <div className="mt-3 grid grid-cols-2 md:grid-cols-4 gap-3 text-center">
          <div className="rounded-md border p-3">
            <div className="text-[10px] uppercase tracking-wide text-[var(--text-3)]">Readiness</div>
            <div className={`mt-1 text-lg font-bold ${avgReadiness < 3 ? "text-[var(--red)]" : "text-[var(--green)]"}`}>
              {avgReadiness.toFixed(1)}/5
            </div>
            <div className="text-[11px] text-[var(--text-3)]">{avgReadiness < 3 ? "Rest day" : "Cleared"}</div>
          </div>
          <div className="rounded-md border p-3">
            <div className="text-[10px] uppercase tracking-wide text-[var(--text-3)]">Checks done</div>
            <div className="mt-1 text-lg font-bold">
              {Object.values(checks).filter(Boolean).length}/{MORNING_CHECKS.length + PRETRADE_CHECKS.length + PRE_RELEASE_CHECKS.length}
            </div>
            <div className="text-[11px] text-[var(--text-3)]">{pretradeAllChecked ? "Cleared to execute" : "Open a checklist below"}</div>
          </div>
          <div className="rounded-md border p-3">
            <div className="text-[10px] uppercase tracking-wide text-[var(--text-3)]">Bias written</div>
            <div className="mt-1 text-lg font-bold">
              {activePairs.filter((p) => bias[p]?.trim()).length}/{activePairs.length}
            </div>
            <div className="text-[11px] text-[var(--text-3)]">pairs ({activePairs.join(", ")})</div>
          </div>
          <div className="rounded-md border p-3">
            <div className="text-[10px] uppercase tracking-wide text-[var(--text-3)]">Today&apos;s limits</div>
            <div className="mt-1 text-lg font-bold">
              {maxTrades} trades · {riskPerTrade}%
            </div>
            <div className="text-[11px] text-[var(--text-3)]">max daily {maxDailyRisk}%</div>
          </div>
        </div>
      </div>

      {/* All-clear banner */}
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

      {/* ── Section 1: Readiness ── */}
      <CollapsibleSection id="readiness" title="1 · Readiness Scorecard" expanded={expanded} setExpanded={setExpanded}
        badge={avgReadiness < 3 ? "⚠ REST DAY" : "✓ OK"} badgeColor={avgReadiness < 3 ? "var(--red)" : "var(--green)"}>
        <div className="grid grid-cols-3 gap-4">
          {([
            { key: "sleep", label: "Sleep" },
            { key: "stress", label: "Stress (low=good)" },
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
          {avgReadiness < 3 ? "⚠ Readiness below 3 — mandatory rest day. Charts stay closed." : "✓ Readiness OK — cleared to trade."}
        </div>
      </CollapsibleSection>

      {/* ── Section 2: Morning Checklist ── */}
      <CollapsibleSection id="morning" title="2 · Morning Block (30-60 min)" expanded={expanded} setExpanded={setExpanded}
        badge={`${morningChecked}/${MORNING_CHECKS.length}`}>
        {MORNING_CHECKS.map((label, i) => (
          <CheckRow key={`m${i}`} id={`m${i}`} label={label} checked={!!checks[`m${i}`]} onToggle={toggleCheck} />
        ))}
      </CollapsibleSection>

      {/* ── Section 3: Bias & Levels ── */}
      <CollapsibleSection id="bias" title="3 · Bias & Key Levels per Pair" expanded={expanded} setExpanded={setExpanded}>
        <div className="flex flex-wrap gap-1.5 mb-4">
          {PAIRS.map(p => (
            <button key={p} onClick={() => togglePair(p)}
              className={cn("pill text-[10px] cursor-pointer",
                activePairs.includes(p) ? "bg-[var(--green-soft)] text-[var(--green)] border border-[var(--green)]" : "bg-[var(--bg-3)] text-[var(--text-3)] border border-[var(--rule)]")}>
              {p}
            </button>
          ))}
        </div>
        <div className="space-y-2">
          <p className="text-[11px] text-[var(--text-3)]">
          Read the chain in order — rates first, then the dollar, then the auction. If the three
          disagree, expect chop: trade the range or stay flat.
        </p>
        {activePairs.map(pair => (
            <div key={pair} className="flex items-center gap-3 p-2 bg-[var(--bg-3)] border border-[var(--rule)]">
              <span className="font-mono font-bold text-[13px] w-20">{pair}</span>
              <div className="flex gap-1">
                <BiasBtn active={bias[pair] === "bullish"} onClick={() => toggleBias(pair, "bullish")} color="var(--green)"><TrendingUp className="w-3 h-3" /></BiasBtn>
                <BiasBtn active={bias[pair] === "neutral"} onClick={() => toggleBias(pair, "neutral")} color="var(--text-3)"><Minus className="w-3 h-3" /></BiasBtn>
                <BiasBtn active={bias[pair] === "bearish"} onClick={() => toggleBias(pair, "bearish")} color="var(--red)"><TrendingDown className="w-3 h-3" /></BiasBtn>
              </div>
              <div className="flex-1 grid grid-cols-2 gap-2">
                <Input value={levels[pair]?.buySide ?? ""} onChange={e => setLevel(pair, "buySide", e.target.value)}
                  placeholder="Buy-side liquidity" className="h-7 text-[11px] bg-[var(--bg-2)]" />
                <Input value={levels[pair]?.sellSide ?? ""} onChange={e => setLevel(pair, "sellSide", e.target.value)}
                  placeholder="Sell-side liquidity" className="h-7 text-[11px] bg-[var(--bg-2)]" />
              </div>
            </div>
          ))}
        </div>
      </CollapsibleSection>

      {/* ── Section 4: High-impact news ── */}
      <CollapsibleSection id="news" title="4 · High-Impact News Today" expanded={expanded} setExpanded={setExpanded}
        icon={<Newspaper className="w-3 h-3" />}>
        {news.length === 0 ? (
          <p className="text-[11px] text-[var(--text-3)] italic">No high-impact news detected. Run the macro pipeline for live data.</p>
        ) : (
          <div className="space-y-1">
            {news.map((n, i) => (
              <div key={i} className="flex items-center gap-3 text-[11px] p-2 bg-[var(--bg-3)] border border-[var(--rule)]">
                <span className="font-mono w-12 text-[var(--text-3)]">{n.time ?? "—"}</span>
                <span className="font-bold w-10">{n.currency ?? "—"}</span>
                <span className={cn("pill text-[9px] capitalize", impactOf(n) === "high" ? "bg-[var(--red-soft)] text-[var(--red)]" : "bg-[var(--gold-soft)] text-[var(--gold)]")}>{impactOf(n) || "—"}</span>
                <span className="flex-1 font-serif text-[var(--text-2)]">{n.event}</span>
              </div>
            ))}
          </div>
        )}
      </CollapsibleSection>

      {/* ── Section 5: Pre-Trade Checklist ── */}
      <CollapsibleSection id="pretrade" title="5 · Pre-Trade Checklist (all 10 = YES or no trade)" expanded={expanded} setExpanded={setExpanded}
        badge={`${pretradeChecked}/${PRETRADE_CHECKS.length}`}
        badgeColor={pretradeAllChecked ? "var(--green)" : undefined}>
        {PRETRADE_CHECKS.map((label, i) => (
          <CheckRow key={`p${i}`} id={`p${i}`} label={label} checked={!!checks[`p${i}`]} onToggle={toggleCheck} />
        ))}
      </CollapsibleSection>

      {/* ── Section 5b: Pre-release checklist (post 2) ── */}
      <CollapsibleSection id="prerelease" title="5b · Pre-Release Checklist (5 = written or you are not ready)" expanded={expanded} setExpanded={setExpanded}
        badge={`${prereleaseChecked}/${PRE_RELEASE_CHECKS.length}`}
        badgeColor={prereleaseAllChecked ? "var(--green)" : undefined}>
        <p className="text-[11px] text-[var(--text-3)] mb-2">
          Before each release, write the forecast, what is priced in, the path-changer, the dollar's lean,
          and the level. On the bot: <span className="font-mono">bias chain</span>. Levels and scores from the
          Risk Ranges sheet are a weekly background note only — not an entry rule. The post-9 rates view is
          background context only — no stop, size, or entry level came with it.
        </p>
        {PRE_RELEASE_CHECKS.map((label, i) => (
          <CheckRow key={`r${i}`} id={`r${i}`} label={label} checked={!!checks[`r${i}`]} onToggle={toggleCheck} />
        ))}
      </CollapsibleSection>

      {/* ── Section 6: Risk Allocation + Position Size Calculator ── */}
      <CollapsibleSection id="risk" title="6 · Risk Allocation & Position Sizing" expanded={expanded} setExpanded={setExpanded}
        icon={<ShieldCheck className="w-3 h-3" />}>
        <div className="grid grid-cols-3 gap-3 mb-4">
          <div>
            <Label className="text-[11px] text-[var(--text-3)]">Max trades today</Label>
            <Input type="number" value={maxTrades} onChange={e => setMaxTrades(Number(e.target.value))}
              className="bg-[var(--bg-3)] text-[12px] font-mono h-8" />
          </div>
          <div>
            <Label className="text-[11px] text-[var(--text-3)]">Risk per trade (%)</Label>
            <Input type="number" step="0.1" value={riskPerTrade} onChange={e => setRiskPerTrade(Number(e.target.value))}
              className="bg-[var(--bg-3)] text-[12px] font-mono h-8" />
          </div>
          <div>
            <Label className="text-[11px] text-[var(--text-3)]">Max daily risk (%)</Label>
            <Input type="number" step="0.1" value={maxDailyRisk} onChange={e => setMaxDailyRisk(Number(e.target.value))}
              className="bg-[var(--bg-3)] text-[12px] font-mono h-8" />
          </div>
        </div>
        <PositionSizeCalculator />
      </CollapsibleSection>

      {/* ── Section 7: Game Plan ── */}
      <CollapsibleSection id="plan" title="7 · Game Plan Notes" expanded={expanded} setExpanded={setExpanded}>
        <Textarea value={gamePlan} onChange={e => setGamePlan(e.target.value)} rows={3}
          placeholder="What's your thesis for today? What are you watching for?"
          className="bg-[var(--bg-3)] resize-none" />
      </CollapsibleSection>

      {/* ── Section 8: Never Do ── */}
      <CollapsibleSection id="never" title="8 · Never Do" expanded={expanded} setExpanded={setExpanded}
        icon={<Ban className="w-3 h-3" />}>
        {NEVER_DO.map((label, i) => (
          <div key={i} className="flex items-center gap-2 p-2 text-[12px] font-serif text-[var(--text-2)]">
            <Ban className="w-3 h-3 text-[var(--red)] flex-shrink-0" />
            {label}
          </div>
        ))}
      </CollapsibleSection>

      <Button onClick={saveRoutine} disabled={saving}
        className="w-full mt-4 bg-[var(--green)] text-[var(--paper)] hover:bg-[var(--green)]/90">
        {saving ? "Saving…" : "Save Daily Routine"}
      </Button>

      {/* Tested sheet footer — same numbers as Playbooks */}
      <div className="edgelog-card p-4 mt-6">
        <div className="grid grid-cols-4 gap-3 text-center">
          <div><p className="text-[10px] text-[var(--text-3)] uppercase">Win rate</p><p className="text-[16px] font-bold font-serif text-[var(--text-1)]">{sheetStats.headline.winRatePct}%</p></div>
          <div><p className="text-[10px] text-[var(--text-3)] uppercase">Expectancy</p><p className="text-[16px] font-bold font-serif text-[var(--green)]">+{sheetStats.headline.expectancyR.toFixed(2)}R</p></div>
          <div><p className="text-[10px] text-[var(--text-3)] uppercase">Total R</p><p className="text-[16px] font-bold font-serif text-[var(--green)]">+{sheetStats.headline.totalR.toFixed(1)}R</p></div>
          <div><p className="text-[10px] text-[var(--text-3)] uppercase">Max loss streak</p><p className="text-[16px] font-bold font-serif text-[var(--text-1)]">{sheetStats.headline.maxLossStreak}</p></div>
        </div>
        <p className="text-[10px] text-[var(--text-4)] mt-2 text-center italic">
          Tested 687-chart sheet as of {sheetStats.asOf}. Hot and cold phases are normal. A month at 40-55% does not mean the edge is broken.
        </p>
      </div>
    </div>
  );
}

// ── Sub-components ──

function CollapsibleSection({ id, title, expanded, setExpanded, badge, badgeColor, icon, children }: {
  id: string; title: string; expanded: string | null; setExpanded: (v: string | null) => void;
  badge?: string; badgeColor?: string; icon?: React.ReactNode; children: React.ReactNode;
}) {
  const isExpanded = expanded === id;
  return (
    <div className="edgelog-card overflow-hidden mb-3">
      <button onClick={() => setExpanded(isExpanded ? null : id)}
        className="w-full flex items-center justify-between p-4 text-left hover:bg-[var(--bg-2)] transition-colors">
        <div className="flex items-center gap-2">
          {icon}
          <h3 className="text-sm font-semibold text-[var(--text-1)]">{title}</h3>
        </div>
        <div className="flex items-center gap-3">
          {badge && (
            <span className="text-[10px] font-mono font-bold" style={{ color: badgeColor || "var(--text-3)" }}>{badge}</span>
          )}
          {isExpanded ? <ChevronDown className="w-4 h-4 text-[var(--text-3)]" /> : <ChevronRight className="w-4 h-4 text-[var(--text-3)]" />}
        </div>
      </button>
      {isExpanded && <div className="px-4 pb-4 border-t border-[var(--rule)] pt-3">{children}</div>}
    </div>
  );
}

function CheckRow({ id, label, checked, onToggle }: { id: string; label: string; checked: boolean; onToggle: (id: string) => void }) {
  return (
    <label className="flex items-start gap-3 p-2 cursor-pointer hover:bg-[var(--bg-3)] transition-colors">
      <span className={cn("flex h-5 w-5 items-center justify-center border mt-0.5 flex-shrink-0",
        checked ? "border-[var(--green)] bg-[var(--green)]" : "border-[var(--text-3)]")}>
        {checked && <Check className="w-3 h-3 text-[var(--paper)]" />}
      </span>
      <input type="checkbox" className="hidden" checked={checked} onChange={() => onToggle(id)} />
      <span className={cn("text-[12px] font-serif leading-relaxed flex-1",
        checked ? "text-[var(--text-3)] line-through" : "text-[var(--text-1)]")}>
        {label}
      </span>
    </label>
  );
}

function BiasBtn({ active, onClick, color, children }: { active: boolean; onClick: () => void; color: string; children: React.ReactNode }) {
  return (
    <button onClick={onClick} className="flex h-7 w-7 items-center justify-center border transition-colors"
      style={{ borderColor: active ? color : "var(--rule)", background: active ? color + "22" : "transparent", color: active ? color : "var(--text-3)" }}>
      {children}
    </button>
  );
}

export default DailyRoutinePage;

/**
 * Today's numbers, straight from the journal: risk on trades opened today,
 * loss on trades closed today, the ready score and today's bias. The bot uses
 * the same numbers, so the page and the phone never disagree.
 */
function TodayStrip() {
  const [t, setT] = useState<any>(null);
  useEffect(() => {
    const load = () => {
      fetch("/api/edgelog/today")
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => setT(d))
        .catch(() => {});
    };
    load();
    window.addEventListener("routine-saved", load);
    return () => window.removeEventListener("routine-saved", load);
  }, []);
  if (!t) return null;

  const money = (n: number) => `$${(Math.round(n * 100) / 100).toFixed(2)}`;
  const biasLine = Object.entries((t.bias ?? {}) as Record<string, string>)
    .map(([pair, view]) => `${pair} ${view}`)
    .join(" · ");
  const holdLabel =
    t.hold === "daily-loss"
      ? "Bot holds new trades: daily loss limit reached"
      : t.hold === "day-risk"
        ? "Bot holds new trades: day risk at 80% or more"
        : "Bot will save a normal trade";

  const cells = [
    { label: "Risk today", value: `${money(t.dayRisk)} / ${money(t.limits.maxOpenAmount)}`, tone: t.dayWarn.length ? "warn" : "ok" },
    { label: "Loss today", value: `${money(t.lossToday)} / ${money(t.limits.maxDailyLossAmount)}`, tone: t.lossWarn.length ? "warn" : "ok" },
    { label: "Ready score", value: t.readyScore != null ? `${t.readyScore} / 5` : "not set", tone: t.readyScore != null && t.readyScore <= 2 ? "warn" : "ok" },
    { label: "Trades today", value: String(t.openedToday), tone: "ok" },
  ] as const;

  return (
    <div className="edgelog-card p-4 mb-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {cells.map((c) => (
          <div key={c.label}>
            <div className="label-mono mb-1">{c.label}</div>
            <div className="text-[16px] font-serif font-bold" style={{ color: c.tone === "warn" ? "var(--red)" : "var(--text-1)" }}>
              {c.value}
            </div>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-3 text-[11px] font-serif text-[var(--text-3)]">
        <span>{biasLine ? `Bias: ${biasLine}` : "Bias: none set today — send `bias EURUSD bullish` to the bot"}</span>
        <span className={t.hold === "none" ? "text-[var(--green)]" : "text-[var(--red)]"}>{holdLabel}</span>
        <span>0.5% per trade = {money(t.limits.perTradeAmount)} on {money(t.limits.equity)}</span>
      </div>
    </div>
  );
}
