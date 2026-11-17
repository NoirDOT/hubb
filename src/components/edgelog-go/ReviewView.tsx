"use client";

import { useState } from "react";
import { Check, NotebookPen, CalendarDays } from "lucide-react";
import { motion } from "framer-motion";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { BELIEFS, saveWeekendReview, type DashboardData } from "./shared";

export function ReviewView({
  data,
  onSaved,
}: {
  data: DashboardData;
  onSaved: () => void;
}) {
  const [beliefs, setBeliefs] = useState<Set<string>>(new Set());
  const [otherBeliefs, setOtherBeliefs] = useState("");
  const [thoughtPatterns, setThoughtPatterns] = useState("");
  const [beliefsBehind, setBeliefsBehind] = useState("");
  const [doNext, setDoNext] = useState("");
  const [stopNext, setStopNext] = useState("");
  const [pauseDecision, setPauseDecision] = useState<"continue" | "pause-live" | "return-to-backtest">("continue");
  const [noteToSelf, setNoteToSelf] = useState("");
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);

  const weekLabel = new Date().toLocaleDateString(undefined, {
    weekday: "long", month: "long", day: "numeric",
  });

  function toggle(b: string) {
    setBeliefs((prev) => {
      const n = new Set(prev);
      if (n.has(b)) n.delete(b); else n.add(b);
      return n;
    });
  }

  async function submit() {
    setSaving(true);
    try {
      await saveWeekendReview({
        weekOf: new Date().toISOString(),
        beliefs: Array.from(beliefs),
        otherBeliefs,
        thoughtPatterns,
        beliefsBehind,
        doNextWeek: doNext,
        stopNextWeek: stopNext,
        pauseDecision,
        noteToSelf,
        tradesCount: data.kpis.closedCount,
        totalR: data.kpis.totalR,
        adherencePct: data.kpis.adherence,
        recurringDemons: data.demons.filter((d) => d.count > 0).map((d) => ({ name: d.name, count: d.count })),
      });
      setDone(true);
      setTimeout(() => {
        setDone(false);
        onSaved();
      }, 1400);
    } finally {
      setSaving(false);
    }
  }

  if (done) {
    return (
      <div className="fade-up flex min-h-[70vh] flex-col items-center justify-center px-6 text-center">
        <motion.div
          initial={{ scale: 0.6, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          className="mb-4 flex h-20 w-20 items-center justify-center rounded-full bg-[var(--primary)]/15"
        >
          <Check className="h-10 w-10 text-[var(--primary)]" />
        </motion.div>
        <h2 className="text-xl font-semibold">Week reviewed, calmly.</h2>
        <p className="mt-2 max-w-xs text-sm text-[var(--muted-foreground)]">
          You saw the beliefs behind the thoughts. Now go live them next week.
        </p>
      </div>
    );
  }

  return (
    <div className="fade-up px-4 pt-6 pb-4">
      <header className="mb-4">
        <div className="flex items-center gap-2">
          <NotebookPen className="h-4 w-4 text-[var(--primary)]" />
          <p className="text-[11px] uppercase tracking-[0.2em] text-[var(--primary)]">Weekend Journal</p>
        </div>
        <h1 className="mt-0.5 text-2xl font-semibold tracking-tight">Read the week calmly</h1>
        <p className="mt-1 flex items-center gap-1.5 text-xs text-[var(--muted-foreground)]">
          <CalendarDays className="h-3.5 w-3.5" /> {weekLabel}
        </p>
      </header>

      <div className="mb-5 rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4">
        <p className="text-xs leading-relaxed text-[var(--muted-foreground)]">
          You are <span className="text-[var(--foreground)]">not</span> fueled by post-trade emotion right now.
          Read your week&apos;s Process Entries, pick up repeated words and hesitation, and surface the beliefs.
        </p>
      </div>

      {/* Week stats */}
      <div className="mb-5 grid grid-cols-3 gap-2">
        <Stat label="Trades" value={`${data.kpis.closedCount}`} />
        <Stat label="Total R" value={`${data.kpis.totalR > 0 ? "+" : ""}${data.kpis.totalR}R`} tone={data.kpis.totalR >= 0 ? "primary" : "danger"} />
        <Stat label="Adherence" value={`${data.kpis.adherence}%`} />
      </div>

      {/* Belief check */}
      <Section title="1 · Belief Check">
        <p className="mb-3 text-xs text-[var(--muted-foreground)]">
          Which beliefs were your thoughts rooted in this week? Check all that apply.
        </p>
        <div className="space-y-1.5">
          {BELIEFS.map((b) => (
            <button
              key={b}
              onClick={() => toggle(b)}
              className={cn(
                "flex w-full items-start gap-2.5 rounded-xl border p-3 text-left text-sm transition",
                beliefs.has(b)
                  ? "border-[var(--primary)] bg-[var(--primary)]/10"
                  : "border-[var(--border)] bg-[var(--card)]"
              )}
            >
              <span
                className={cn(
                  "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border",
                  beliefs.has(b) ? "border-[var(--primary)] bg-[var(--primary)]" : "border-[var(--muted-foreground)]"
                )}
              >
                {beliefs.has(b) && <Check className="h-3 w-3 text-[var(--primary-foreground)]" />}
              </span>
              <span>{b}</span>
            </button>
          ))}
        </div>
        <Textarea
          value={otherBeliefs}
          onChange={(e) => setOtherBeliefs(e.target.value)}
          placeholder="Other beliefs (write them out so they're visible)…"
          rows={2}
          className="mt-2 bg-[var(--background)] resize-none"
        />
      </Section>

      {/* Pattern summary */}
      <Section title="2 · Pattern Summary">
        <Field label="Thought patterns that showed up often">
          <Textarea value={thoughtPatterns} onChange={(e) => setThoughtPatterns(e.target.value)} rows={3} placeholder="e.g. I kept checking P&L after every candle…" className="bg-[var(--background)] resize-none" />
        </Field>
        <Field label="Beliefs behind those patterns" className="mt-3">
          <Textarea value={beliefsBehind} onChange={(e) => setBeliefsBehind(e.target.value)} rows={3} placeholder="e.g. I haven't built real trust in my edge yet…" className="bg-[var(--background)] resize-none" />
        </Field>
      </Section>

      {/* Do / stop / pause */}
      <Section title="3 · Going forward — do / stop / pause">
        <p className="mb-3 text-xs text-[var(--muted-foreground)]">
          Not strategy tweaks. Decide what you will do, stop, or pause so probability can work.
        </p>
        <Field label="What I will DO next week">
          <Textarea value={doNext} onChange={(e) => setDoNext(e.target.value)} rows={2} placeholder="e.g. Remove P&L from my screen while trading." className="bg-[var(--background)] resize-none" />
        </Field>
        <Field label="What I will STOP doing next week" className="mt-3">
          <Textarea value={stopNext} onChange={(e) => setStopNext(e.target.value)} rows={2} placeholder="e.g. Stop checking the balance intraday." className="bg-[var(--background)] resize-none" />
        </Field>
        <Field label="Pause decision" className="mt-3">
          <div className="grid grid-cols-1 gap-2">
            {([
              { v: "continue", label: "Continue live — my foundation is in place" },
              { v: "pause-live", label: "Pause live trading this week" },
              { v: "return-to-backtest", label: "Return to Boss Mode / backtesting" },
            ] as const).map((o) => (
              <button
                key={o.v}
                onClick={() => setPauseDecision(o.v)}
                className={cn(
                  "rounded-xl border px-3 py-2.5 text-left text-sm transition",
                  pauseDecision === o.v ? "border-[var(--primary)] bg-[var(--primary)]/10" : "border-[var(--border)]"
                )}
              >
                {o.label}
              </button>
            ))}
          </div>
        </Field>
        <Field label="Note to myself for next week" className="mt-3">
          <Textarea value={noteToSelf} onChange={(e) => setNoteToSelf(e.target.value)} rows={2} className="bg-[var(--background)] resize-none" />
        </Field>
      </Section>

      <button
        onClick={submit}
        disabled={saving}
        className="w-full rounded-2xl bg-[var(--primary)] py-3.5 text-sm font-semibold text-[var(--primary-foreground)] disabled:opacity-40"
      >
        {saving ? "Saving…" : "Save weekly review"}
      </button>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-6">
      <h2 className="mb-3 text-sm font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Field({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={className}>
      <Label className="mb-1.5 block text-[11px] text-[var(--muted-foreground)]">{label}</Label>
      {children}
    </div>
  );
}

function Stat({ label, value, tone = "default" }: { label: string; value: string; tone?: "default" | "primary" | "danger" }) {
  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-3 text-center">
      <p className="text-[10px] uppercase tracking-wider text-[var(--muted-foreground)]">{label}</p>
      <p className={cn("mt-1 text-lg font-semibold tabular-nums", tone === "primary" && "text-[var(--primary)]", tone === "danger" && "text-destructive")}>
        {value}
      </p>
    </div>
  );
}
