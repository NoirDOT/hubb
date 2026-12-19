"use client";

import { useEffect, useState, useCallback } from "react";
import { Sunrise, Save, Newspaper, Target, ShieldCheck, TrendingUp, TrendingDown, Minus } from "lucide-react";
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

const SESSIONS = ["London", "New York", "Asia", "Sydney"];
const PAIRS = ["EURUSD", "GBPUSD", "USDJPY", "XAUUSD", "AUDUSD", "USDCAD", "US30", "NAS100"];

interface NewsItem { time?: string; currency?: string; impact?: string; event?: string }

export function PreMarketPage() {
  const [routine, setRoutine] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  // form state
  const [bias, setBias] = useState<Record<string, "bullish" | "bearish" | "neutral">>({});
  const [levels, setLevels] = useState<Record<string, { buySide: string; sellSide: string }>>({});
  const [news, setNews] = useState<NewsItem[]>([]);
  const [session, setSession] = useState("London");
  const [kzStart, setKzStart] = useState("07:00");
  const [kzEnd, setKzEnd] = useState("10:00");
  const [maxTrades, setMaxTrades] = useState(3);
  const [riskPerTrade, setRiskPerTrade] = useState(1.0);
  const [maxDailyRisk, setMaxDailyRisk] = useState(3.0);
  const [notes, setNotes] = useState("");
  const [activePairs, setActivePairs] = useState<string[]>(["EURUSD", "XAUUSD"]);
  const { toast } = useToast();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      // Fetch today's routine + today's high-impact news from Quant Macro
      const [prRes, newsRes] = await Promise.all([
        fetch("/api/edgelog/pre-market").then(r => r.json()),
        fetch("/api/quant-macro/macro-data").then(r => r.json()).catch(() => null),
      ]);
      if (prRes.routine) {
        const r = prRes.routine;
        setRoutine(r);
        setBias(JSON.parse(r.biasJson || "{}"));
        setLevels(JSON.parse(r.levelsJson || "{}"));
        setNews(JSON.parse(r.newsJson || "[]"));
        setSession(r.session || "London");
        setKzStart(r.killzoneStart || "07:00");
        setKzEnd(r.killzoneEnd || "10:00");
        setMaxTrades(r.maxTrades || 3);
        setRiskPerTrade(r.riskPerTrade || 1.0);
        setMaxDailyRisk(r.maxDailyRisk || 3.0);
        setNotes(r.notes || "");
      }
      // Pull high-impact news from the macro snapshot
      if (newsRes?.calendar) {
        const today = new Date().toISOString().slice(0, 10);
        const highImpact = (newsRes.calendar as NewsItem[]).filter(
          (c: any) => {
            const imp = String(c.impact ?? c.importance ?? "").toLowerCase();
            return imp === "high" || imp === "medium";
          }
        );
        setNews(highImpact.slice(0, 8));
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  function toggleBias(pair: string, b: "bullish" | "bearish" | "neutral") {
    setBias(prev => ({ ...prev, [pair]: prev[pair] === b ? "neutral" : b }));
  }
  function setLevel(pair: string, side: "buySide" | "sellSide", val: string) {
    setLevels(prev => {
      const existing = prev[pair] || {};
      return { ...prev, [pair]: { ...existing, [side]: val } };
    });
  }
  function togglePair(pair: string) {
    setActivePairs(prev => prev.includes(pair) ? prev.filter(p => p !== pair) : [...prev, pair]);
  }

  async function save() {
    setSaving(true);
    try {
      const res = await fetch("/api/edgelog/pre-market", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bias, levels, news, session,
          killzoneStart: kzStart, killzoneEnd: kzEnd,
          maxTrades, riskPerTrade, maxDailyRisk, notes,
        }),
      });
      if (res.ok) {
        toast({ title: "Pre-market routine saved", duration: 2500 });
        load();
      }
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <div className="p-8 text-center text-[var(--text-3)]">Loading…</div>;

  return (
    <div className="p-5 md:p-8 max-w-[1200px] mx-auto">
      <PageHeader
        title="Pre-Market Routine"
        subtitle="Boss Mode — define your plan before the session opens."
        icon={<Sunrise className="w-5 h-5" />}
        right={
          <Button onClick={save} disabled={saving}
            className="bg-[var(--green)] text-[var(--paper)] hover:bg-[var(--green)]/90">
            <Save className="w-4 h-4 mr-2" /> {saving ? "Saving…" : "Save Routine"}
          </Button>
        }
      />

      {/* (1) Bias per pair */}
      <Section icon={<TrendingUp className="w-4 h-4" />} title="1 · Bias per pair" step="1">
        <div className="flex flex-wrap gap-1.5 mb-4">
          {PAIRS.map(p => (
            <button key={p} onClick={() => togglePair(p)}
              className={`pill text-[10px] cursor-pointer ${activePairs.includes(p) ? "bg-[var(--green-soft)] text-[var(--green)] border border-[var(--green)]" : "bg-[var(--bg-3)] text-[var(--text-3)] border border-[var(--rule)]"}`}>
              {p}
            </button>
          ))}
        </div>
        <div className="space-y-2">
          {activePairs.map(pair => (
            <div key={pair} className="flex items-center gap-3 p-2 bg-[var(--bg-3)] border border-[var(--rule)]">
              <span className="font-mono font-bold text-[13px] w-20">{pair}</span>
              <div className="flex gap-1">
                <BiasBtn active={bias[pair] === "bullish"} onClick={() => toggleBias(pair, "bullish")}
                  color="var(--green)"><TrendingUp className="w-3 h-3" /></BiasBtn>
                <BiasBtn active={bias[pair] === "neutral"} onClick={() => toggleBias(pair, "neutral")}
                  color="var(--text-3)"><Minus className="w-3 h-3" /></BiasBtn>
                <BiasBtn active={bias[pair] === "bearish"} onClick={() => toggleBias(pair, "bearish")}
                  color="var(--red)"><TrendingDown className="w-3 h-3" /></BiasBtn>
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
      </Section>

      {/* (2) High-impact news today */}
      <Section icon={<Newspaper className="w-4 h-4" />} title="2 · High-impact news today" step="2">
        {news.length === 0 ? (
          <p className="text-[11px] text-[var(--text-3)] italic">No high-impact news detected. Run the macro pipeline for live data.</p>
        ) : (
          <div className="space-y-1">
            {news.map((n, i) => (
              <div key={i} className="flex items-center gap-3 text-[11px] p-2 bg-[var(--bg-3)] border border-[var(--rule)]">
                <span className="font-mono w-12 text-[var(--text-3)]">{n.time ?? "—"}</span>
                <span className="font-bold w-10">{n.currency ?? "—"}</span>
                <span className={`pill text-[9px] ${n.impact === "High" ? "bg-[var(--red-soft)] text-[var(--red)]" : "bg-[var(--gold-soft)] text-[var(--gold)]"}`}>{n.impact}</span>
                <span className="flex-1 font-serif text-[var(--text-2)]">{n.event}</span>
              </div>
            ))}
          </div>
        )}
      </Section>

      {/* (3) Session window + risk allocation */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Section icon={<Target className="w-4 h-4" />} title="3 · Session window" step="3">
          <Label className="text-[11px] text-[var(--text-3)]">Session</Label>
          <Select value={session} onValueChange={setSession}>
            <SelectTrigger className="bg-[var(--bg-3)] mt-1"><SelectValue /></SelectTrigger>
            <SelectContent>{SESSIONS.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
          </Select>
          <div className="grid grid-cols-2 gap-2 mt-2">
            <div>
              <Label className="text-[11px] text-[var(--text-3)]">Killzone start</Label>
              <Input value={kzStart} onChange={e => setKzStart(e.target.value)} className="bg-[var(--bg-3)] text-[12px] font-mono" placeholder="07:00" />
            </div>
            <div>
              <Label className="text-[11px] text-[var(--text-3)]">Killzone end</Label>
              <Input value={kzEnd} onChange={e => setKzEnd(e.target.value)} className="bg-[var(--bg-3)] text-[12px] font-mono" placeholder="10:00" />
            </div>
          </div>
        </Section>

        <Section icon={<ShieldCheck className="w-4 h-4" />} title="4 · Risk allocation" step="4">
          <div className="space-y-2">
            <div>
              <Label className="text-[11px] text-[var(--text-3)]">Max trades today</Label>
              <Input type="number" value={maxTrades} onChange={e => setMaxTrades(Number(e.target.value))}
                className="bg-[var(--bg-3)] text-[12px] font-mono" />
            </div>
            <div>
              <Label className="text-[11px] text-[var(--text-3)]">Risk per trade (%)</Label>
              <Input type="number" step="0.1" value={riskPerTrade} onChange={e => setRiskPerTrade(Number(e.target.value))}
                className="bg-[var(--bg-3)] text-[12px] font-mono" />
            </div>
            <div>
              <Label className="text-[11px] text-[var(--text-3)]">Max daily risk (%)</Label>
              <Input type="number" step="0.1" value={maxDailyRisk} onChange={e => setMaxDailyRisk(Number(e.target.value))}
                className="bg-[var(--bg-3)] text-[12px] font-mono" />
            </div>
          </div>
        </Section>
      </div>

      {/* (5) Notes */}
      <Section icon={<Sunrise className="w-4 h-4" />} title="5 · Game plan notes" step="5">
        <Textarea value={notes} onChange={e => setNotes(e.target.value)} rows={3}
          placeholder="What's your thesis for today? What are you watching for?"
          className="bg-[var(--bg-3)] resize-none" />
      </Section>

      {/* Position Size Calculator */}
      <PositionSizeCalculator />

      <Button onClick={save} disabled={saving}
        className="w-full mt-4 bg-[var(--green)] text-[var(--paper)] hover:bg-[var(--green)]/90">
        <Save className="w-4 h-4 mr-2" /> {saving ? "Saving…" : "Save Pre-Market Routine"}
      </Button>
    </div>
  );
}

function Section({ icon, title, step, children }: { icon: React.ReactNode; title: string; step: string; children: React.ReactNode }) {
  return (
    <div className="edgelog-card p-4 mb-4">
      <div className="flex items-center gap-2 mb-3">
        <span className="flex h-6 w-6 items-center justify-center bg-[var(--green-soft)] text-[var(--green)] text-[11px] font-bold rounded-full">{step}</span>
        <span className="text-[var(--green)]">{icon}</span>
        <h3 className="text-sm font-semibold text-[var(--text-1)]">{title.replace(/^\d · /, "")}</h3>
      </div>
      {children}
    </div>
  );
}

function BiasBtn({ active, onClick, color, children }: { active: boolean; onClick: () => void; color: string; children: React.ReactNode }) {
  return (
    <button onClick={onClick}
      className="flex h-7 w-7 items-center justify-center border transition-colors"
      style={{
        borderColor: active ? color : "var(--rule)",
        background: active ? color + "22" : "transparent",
        color: active ? color : "var(--text-3)",
      }}>
      {children}
    </button>
  );
}

export default PreMarketPage;
