"use client";

import { useEffect, useState, useCallback } from "react";
import { NotebookPen, Check } from "lucide-react";
import { PageHeader } from "@/components/edgelog/period-selector";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Checkbox } from "@/components/ui/checkbox";

const BELIEFS = [
  "Attachment to short-term wins and losses",
  "Lack of trust in the statistical edge of my strategy",
  "Tying my self-worth to trade outcomes",
  "Excessive fear of losing streaks / drawdowns",
  "The urge to \u201cbe right\u201d or hit a big one",
  "Trading out of boredom / just to have action",
];

const PAUSE_OPTIONS = [
  { value: "continue", label: "Continue live — my foundation is in place", color: "var(--green)" },
  { value: "pause-live", label: "Pause live trading this week", color: "var(--gold)" },
  { value: "return-to-backtest", label: "Return to Boss Mode / backtesting", color: "var(--purple)" },
];

export function WeekendReviewPage() {
  const [beliefs, setBeliefs] = useState<Set<string>>(new Set());
  const [otherBeliefs, setOtherBeliefs] = useState("");
  const [thoughtPatterns, setThoughtPatterns] = useState("");
  const [beliefsBehind, setBeliefsBehind] = useState("");
  const [doNextWeek, setDoNextWeek] = useState("");
  const [stopNextWeek, setStopNextWeek] = useState("");
  const [pauseDecision, setPauseDecision] = useState("continue");
  const [noteToSelf, setNoteToSelf] = useState("");
  const [stats, setStats] = useState({ tradesCount: 0, totalR: 0, adherencePct: 0 });
  const [submitting, setSubmitting] = useState(false);
  const { toast } = useToast();

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/edgelog/analytics?days=7");
      if (res.ok) {
        const d = await res.json();
        const trades = d.trades || [];
        const closed = trades.filter((t: any) => t.status === "closed");
        const totalR = closed.reduce((s: number, t: any) => s + (t.rMultiple || 0), 0);
        const adhered = closed.filter((t: any) => t.executedAsWritten).length;
        setStats({
          tradesCount: closed.length,
          totalR: Math.round(totalR * 100) / 100,
          adherencePct: closed.length ? Math.round((adhered / closed.length) * 100) : 0,
        });
      }
    } catch {
      // analytics route shape may differ; stats stay at 0
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  function toggle(b: string) {
    setBeliefs(prev => {
      const n = new Set(prev);
      if (n.has(b)) n.delete(b); else n.add(b);
      return n;
    });
  }

  async function submit() {
    setSubmitting(true);
    try {
      const res = await fetch("/api/edgelog/weekend-reviews", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          beliefs: Array.from(beliefs),
          otherBeliefs,
          thoughtPatterns,
          beliefsBehind,
          doNextWeek,
          stopNextWeek,
          pauseDecision,
          noteToSelf,
          tradesCount: stats.tradesCount,
          totalR: stats.totalR,
          adherencePct: stats.adherencePct,
        }),
      });
      if (res.ok) {
        toast({ title: "Weekend review saved.", duration: 2500 });
        setBeliefs(new Set()); setOtherBeliefs(""); setThoughtPatterns("");
        setBeliefsBehind(""); setDoNextWeek(""); setStopNextWeek("");
        setPauseDecision("continue"); setNoteToSelf("");
      }
    } finally {
      setSubmitting(false);
    }
  }

  const canSubmit = beliefs.size > 0 || thoughtPatterns.trim() || doNextWeek.trim();

  return (
    <div>
      <PageHeader
        title="Weekend Review"
        subtitle="Calm, process-only weekly reflection."
        icon={<NotebookPen size={20} />}
        right={
          <span style={{ fontFamily: "var(--font-geist-mono)", fontSize: 12, color: "var(--text-3)" }}>
            {stats.tradesCount} trades · {stats.totalR > 0 ? "+" : ""}{stats.totalR}R · {stats.adherencePct}% adherence
          </span>
        }
      />

      {/* intro */}
      <div style={{
        border: "1px solid var(--rule)", background: "var(--paper-2)",
        padding: 14, marginBottom: 20,
      }}>
        <p style={{ fontSize: 12, color: "var(--text-3)", lineHeight: 1.5 }}>
          You are not fueled by post-trade emotion right now. Read your week&apos;s Process Entries,
          pick up repeated words and hesitation, and surface the beliefs behind the thoughts.
        </p>
      </div>

      <div style={{ background: "var(--paper)", border: "1px solid var(--rule)", padding: 20 }}>
        {/* (1) Belief Check */}
        <SectionLabel n="1" label="Belief Check" />
        <p style={{ fontSize: 12, color: "var(--text-3)", marginBottom: 12 }}>
          Which beliefs were your thoughts rooted in this week? Check all that apply.
        </p>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {BELIEFS.map(b => (
            <button
              key={b}
              onClick={() => toggle(b)}
              style={{
                display: "flex", alignItems: "flex-start", gap: 10,
                padding: 12, textAlign: "left", cursor: "pointer",
                border: `1px solid ${beliefs.has(b) ? "var(--green)" : "var(--rule)"}`,
                background: beliefs.has(b) ? "var(--green-soft)" : "transparent",
                borderRadius: 0,
              }}
            >
              <span style={{
                width: 16, height: 16, flexShrink: 0, marginTop: 1,
                border: `1px solid ${beliefs.has(b) ? "var(--green)" : "var(--text-3)"}`,
                background: beliefs.has(b) ? "var(--green)" : "transparent",
                display: "flex", alignItems: "center", justifyContent: "center",
              }}>
                {beliefs.has(b) && <Check size={12} style={{ color: "var(--paper)" }} />}
              </span>
              <span style={{ fontSize: 13, color: "var(--text-1)", lineHeight: 1.4 }}>{b}</span>
            </button>
          ))}
        </div>
        <LabelMini style={{ marginTop: 12 }}>Other beliefs</LabelMini>
        <Textarea
          value={otherBeliefs}
          onChange={e => setOtherBeliefs(e.target.value)}
          rows={2}
          placeholder="Write them out so they're visible…"
          style={{ background: "var(--paper-2)", borderRadius: 0, resize: "none" }}
        />

        <Separator style={{ margin: "20px 0" }} />

        {/* (2) Pattern Summary */}
        <SectionLabel n="2" label="Pattern Summary" />
        <LabelMini>Thought patterns that showed up often</LabelMini>
        <Textarea
          value={thoughtPatterns}
          onChange={e => setThoughtPatterns(e.target.value)}
          rows={3}
          placeholder="e.g. I kept checking P&L after every candle…"
          style={{ background: "var(--paper-2)", borderRadius: 0, resize: "none" }}
        />
        <LabelMini style={{ marginTop: 10 }}>Beliefs behind those patterns</LabelMini>
        <Textarea
          value={beliefsBehind}
          onChange={e => setBeliefsBehind(e.target.value)}
          rows={3}
          placeholder="e.g. I haven't built real trust in my edge yet…"
          style={{ background: "var(--paper-2)", borderRadius: 0, resize: "none" }}
        />

        <Separator style={{ margin: "20px 0" }} />

        {/* (3) Going forward */}
        <SectionLabel n="3" label="Going forward — do / stop / pause" />
        <p style={{ fontSize: 12, color: "var(--text-3)", marginBottom: 12 }}>
          Not strategy tweaks. Decide what you will do, stop, or pause so probability can work.
        </p>
        <LabelMini>What I will DO next week</LabelMini>
        <Textarea
          value={doNextWeek}
          onChange={e => setDoNextWeek(e.target.value)}
          rows={2}
          placeholder="e.g. Remove P&L from my screen while trading."
          style={{ background: "var(--paper-2)", borderRadius: 0, resize: "none" }}
        />
        <LabelMini style={{ marginTop: 10 }}>What I will STOP doing next week</LabelMini>
        <Textarea
          value={stopNextWeek}
          onChange={e => setStopNextWeek(e.target.value)}
          rows={2}
          placeholder="e.g. Stop checking the balance intraday."
          style={{ background: "var(--paper-2)", borderRadius: 0, resize: "none" }}
        />
        <LabelMini style={{ marginTop: 10 }}>Pause decision</LabelMini>
        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 6 }}>
          {PAUSE_OPTIONS.map(o => (
            <button
              key={o.value}
              onClick={() => setPauseDecision(o.value)}
              style={{
                padding: 12, fontSize: 13, textAlign: "left", cursor: "pointer",
                border: `1px solid ${pauseDecision === o.value ? o.color : "var(--rule)"}`,
                background: pauseDecision === o.value ? `var(--${o.value === "continue" ? "green" : o.value === "pause-live" ? "gold" : "purple"}-soft)` : "transparent",
                color: pauseDecision === o.value ? o.color : "var(--text-2)",
                borderRadius: 0,
              }}
            >
              {o.label}
            </button>
          ))}
        </div>
        <LabelMini style={{ marginTop: 10 }}>Note to myself for next week</LabelMini>
        <Textarea
          value={noteToSelf}
          onChange={e => setNoteToSelf(e.target.value)}
          rows={2}
          style={{ background: "var(--paper-2)", borderRadius: 0, resize: "none" }}
        />

        <Button
          onClick={submit}
          disabled={!canSubmit || submitting}
          style={{
            width: "100%", marginTop: 20, borderRadius: 0,
            background: "var(--green)", color: "var(--paper)",
            opacity: (!canSubmit || submitting) ? 0.4 : 1,
          }}
        >
          {submitting ? "Saving…" : "Save Weekend Review"}
        </Button>
      </div>
    </div>
  );
}

function LabelMini({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  return <Label style={{ display: "block", marginBottom: 4, fontSize: 11, color: "var(--text-3)", ...style }}>{children}</Label>;
}
function SectionLabel({ n, label }: { n: string; label: string }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
      <span style={{
        display: "flex", alignItems: "center", justifyContent: "center",
        width: 18, height: 18, fontSize: 10, fontWeight: 700,
        background: "var(--green-soft)", color: "var(--green)", borderRadius: "50%",
      }}>{n}</span>
      <span style={{ fontSize: 14, fontWeight: 600, color: "var(--text-1)" }}>{label}</span>
    </div>
  );
}

export default WeekendReviewPage;
