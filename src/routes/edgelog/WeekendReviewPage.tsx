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
import { WeekInReviewCard } from "@/components/edgelog/WeekInReviewCard";
import { WeekReviewLog } from "@/components/edgelog/WeekReviewLog";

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
  const [weekEntries, setWeekEntries] = useState<any[]>([]);
  const [demons, setDemons] = useState<any[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const { toast } = useToast();

  // ── The core PDF workflow: read the week's Process Entries + demon tally
  //    BEFORE filling out the belief check. The Weekend Journal says:
  //    "Read your week's Process Journals, pick up repeated words and hesitation,
  //     and surface the beliefs behind the thoughts."
  const load = useCallback(async () => {
    const weekStart = new Date();
    weekStart.setUTCHours(0, 0, 0, 0);
    weekStart.setUTCDate(weekStart.getUTCDate() - ((weekStart.getUTCDay() + 6) % 7));
    try {
      // Same numbers as the bot's `weekend` message and the card below:
      // this week (Monday to Sunday), trades counted by open time.
      const [wkRes, rvRes, peRes, dmRes] = await Promise.all([
        fetch("/api/edgelog/week-review"),
        fetch("/api/edgelog/weekend-reviews"),
        fetch("/api/edgelog/process-entries?limit=50&days=7"),
        fetch("/api/edgelog/demons"),
      ]);
      if (wkRes.ok) {
        const d = await wkRes.json();
        const s = d.stats || {};
        const graded = Number(s.graded) || 0;
        const broken = Number(s.rulesBroken) || 0;
        setStats({
          tradesCount: Number(s.trades) || 0,
          totalR: Math.round((Number(s.totalR) || 0) * 100) / 100,
          adherencePct: graded ? Math.round(((graded - broken) / graded) * 100) : 0,
        });
      }
      // Load this week's saved answers, so the form does not start blank.
      if (rvRes.ok) {
        const d = await rvRes.json();
        const saved = (d.reviews || []).find(
          (r: any) => new Date(r.weekOf).getTime() === weekStart.getTime()
        );
        if (saved) {
          try { setBeliefs(new Set(JSON.parse(saved.beliefsJson || "[]"))); } catch { /* keep empty */ }
          setOtherBeliefs(saved.otherBeliefs ?? "");
          setThoughtPatterns(saved.thoughtPatterns ?? "");
          setBeliefsBehind(saved.beliefsBehind ?? "");
          setDoNextWeek(saved.doNextWeek ?? "");
          setStopNextWeek(saved.stopNextWeek ?? "");
          setPauseDecision(saved.pauseDecision ?? "continue");
          setNoteToSelf(saved.noteToSelf ?? "");
        }
      }
      if (peRes.ok) {
        const d = await peRes.json();
        setWeekEntries(d.entries || []);
      }
      if (dmRes.ok) {
        const d = await dmRes.json();
        setDemons((d.demons || []).filter((dm: any) =>
          dm.count > 0 && dm.lastSeen && new Date(dm.lastSeen).getTime() >= weekStart.getTime()
        ));
      }
    } catch {
      // graceful — stats stay at 0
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
          recurringDemons: demons.map((d: any) => ({ name: d.name, count: d.count })),
        }),
      });
      if (res.ok) {
        // Keep the answers on screen so the trader can read them back.
        toast({ title: "Weekend review saved.", duration: 2500 });
        // The saved-weeks list below reloads and shows this week.
        if (typeof window !== "undefined") {
          window.dispatchEvent(new Event("weekend-review-saved"));
        }
      } else {
        const j = await res.json().catch(() => ({}));
        toast({ title: "Not saved", description: j?.error || `HTTP ${res.status}`, variant: "destructive", duration: 4000 });
      }
    } catch (e) {
      toast({ title: "Not saved", description: e instanceof Error ? e.message : "Network error", variant: "destructive", duration: 4000 });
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

      {/* the short week-in-review form — count and total R already filled in */}
      <WeekInReviewCard />

      {/* every saved week: the dates, the numbers and what you wrote */}
      <WeekReviewLog />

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

      {/* ── The week's Process Entries — read them before the belief check ── */}
      {weekEntries.length > 0 && (
        <div style={{ marginBottom: 20 }}>
          <h3 style={{ fontSize: 13, fontWeight: 600, color: "var(--text-1)", marginBottom: 10 }}>
            This Week&apos;s Process Entries ({weekEntries.length})
          </h3>
          <div style={{ maxHeight: 320, overflowY: "auto", border: "1px solid var(--rule)", background: "var(--paper)" }}>
            {weekEntries.map((e: any) => {
              const emoColor = e.emotionTag === "calm" ? "var(--green)" :
                e.emotionTag === "revenge" ? "var(--red)" :
                e.emotionTag === "fomo" || e.emotionTag === "greed" ? "var(--gold)" :
                e.emotionTag === "fear" ? "var(--blue)" : "var(--text-3)";
              return (
                <div key={e.id} style={{ padding: "10px 12px", borderBottom: "1px solid var(--rule)" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span style={{ fontFamily: "var(--font-geist-mono)", fontWeight: 700, fontSize: 12 }}>{e.instrument}</span>
                      {e.emotionTag && <span style={{ width: 6, height: 6, borderRadius: "50%", background: emoColor }} />}
                      {e.futureReview === "yes" && <span style={{ fontSize: 10, color: "var(--green)" }}>would repeat</span>}
                      {e.futureReview === "no" && <span style={{ fontSize: 10, color: "var(--red)" }}>forcing it</span>}
                    </div>
                    <span style={{ fontSize: 10, color: "var(--text-3)" }}>
                      {new Date(e.date).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })}
                    </span>
                  </div>
                  <p style={{ fontSize: 12, color: "var(--text-2)", margin: "4px 0 0", lineHeight: 1.4, overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical" }}>
                    {e.thoughts}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Active demons this week ── */}
      {demons.length > 0 && (
        <div style={{
          border: "1px solid var(--gold)", background: "var(--gold-soft)",
          padding: 12, marginBottom: 20,
        }}>
          <p style={{ fontSize: 12, fontWeight: 600, color: "var(--text-1)", marginBottom: 6 }}>
            Recurring Demons This Week
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {demons.map((d: any) => (
              <span key={d.id} style={{
                fontSize: 11, padding: "3px 8px",
                background: d.killSwitch ? "var(--red)" : "var(--paper-2)",
                color: d.killSwitch ? "var(--paper)" : "var(--text-2)",
                border: `1px solid ${d.killSwitch ? "var(--red)" : "var(--rule)"}`,
              }}>
                {d.name} ({d.count})
              </span>
            ))}
          </div>
        </div>
      )}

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
