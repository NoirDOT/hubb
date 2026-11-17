"use client";

import { Stamp as StampCardIcon, Flame, ShieldCheck, Plus, RefreshCw, AlertTriangle, Clock } from "lucide-react";
import { motion } from "framer-motion";
import type { DashboardData, ProcessEntry } from "./shared";
import { fmtMoney, fmtR, timeAgo, dayLabel, EMOTIONS } from "./shared";
import { cn } from "@/lib/utils";

const EMOTION_LOOKUP: Record<string, { label: string; color: string }> = Object.fromEntries(
  EMOTIONS.map((e) => [e.value, e])
);

export function TodayView({
  data,
  onCapture,
  onStamp,
  onResetCard,
  stamping,
}: {
  data: DashboardData;
  onCapture: () => void;
  onStamp: () => void;
  onResetCard: () => void;
  stamping: boolean;
}) {
  const { account, stampCard, todayEntries, kpis, demons } = data;
  const activeDemons = demons.filter((d) => d.count > 0);
  const killSwitchTripped = demons.some((d) => d.killSwitch);

  return (
    <div className="fade-up space-y-5 px-4 pt-6 pb-4">
      {/* Header — process-over-results banner */}
      <header className="flex items-end justify-between">
        <div>
          <p className="text-[11px] uppercase tracking-[0.2em] text-[var(--muted-foreground)]">
            {new Date().toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" })}
          </p>
          <h1 className="mt-0.5 text-2xl font-semibold tracking-tight">EdgeLog Go</h1>
        </div>
        <div className="text-right">
          <p className="text-[10px] uppercase tracking-wider text-[var(--muted-foreground)]">Mode</p>
          <p className={cn("text-sm font-medium", account?.mode === "live" ? "text-[var(--primary)]" : "text-amber-400")}>
            {account?.mode === "live" ? "Employee (Live)" : "Backtest"}
          </p>
        </div>
      </header>

      <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4">
        <p className="text-xs leading-relaxed text-[var(--muted-foreground)]">
          <span className="font-medium text-[var(--foreground)]">Protect the process, not the results.</span>{" "}
          Short-term outcomes are random; the edge emerges only when you repeat rule-faithful actions. Today, log
          <span className="text-[var(--primary)]"> before</span> the outcome exists.
        </p>
      </div>

      {/* Kill-switch alert */}
      {killSwitchTripped && (
        <motion.div
          initial={{ opacity: 0, scale: 0.97 }}
          animate={{ opacity: 1, scale: 1 }}
          className="flex items-center gap-3 rounded-2xl border border-destructive/40 bg-destructive/10 p-4"
        >
          <AlertTriangle className="h-5 w-5 text-destructive" />
          <div className="flex-1">
            <p className="text-sm font-semibold text-destructive">STOP TRADING</p>
            <p className="text-xs text-destructive/80">
              A demon hit its kill-switch threshold. Step away, do a Boss Mode review.
            </p>
          </div>
        </motion.div>
      )}

      {/* Stamp card — process adherence, NO P/L */}
      {stampCard && (
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <StampCardIcon className="h-4 w-4 text-[var(--primary)]" />
              <h2 className="text-sm font-semibold">Stamp Card</h2>
            </div>
            <span className="text-xs text-[var(--muted-foreground)]">
              {stampCard.stampedCount}/{stampCard.totalCount} · card {stampCard.completedCards + 1}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-[var(--muted-foreground)]">
            Stamp only when you executed 100% per rules. No P/L. No win/loss.
          </p>
          <div className="mt-3 grid grid-cols-10 gap-1.5">
            {stampCard.boxes.map((b, i) => (
              <div
                key={i}
                className={cn(
                  "aspect-square rounded-[6px] border transition-all",
                  b.stamped
                    ? "border-[var(--primary)] bg-[var(--primary)]/20"
                    : "border-[var(--border)] bg-[var(--muted)]/40"
                )}
                title={b.stamped ? `Stamped ${b.stampedAt ? timeAgo(b.stampedAt) : ""}` : "Empty"}
              >
                {b.stamped && (
                  <div className="flex h-full items-center justify-center">
                    <ShieldCheck className="h-3 w-3 text-[var(--primary)]" />
                  </div>
                )}
              </div>
            ))}
          </div>
          <div className="mt-3 flex gap-2">
            <button
              onClick={onStamp}
              disabled={stamping || stampCard.stampedCount >= stampCard.totalCount}
              className="flex-1 rounded-xl bg-[var(--primary)] py-2.5 text-sm font-semibold text-[var(--primary-foreground)] transition active:scale-[0.98] disabled:opacity-40"
            >
              {stamping ? "Stamping…" : "Stamp — I followed the rules"}
            </button>
            <button
              onClick={onResetCard}
              title="Archive card, start a new 20"
              className="rounded-xl border border-[var(--border)] px-3 py-2.5 text-[var(--muted-foreground)] transition active:scale-95"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
          </div>
        </section>
      )}

      {/* Today's process entries */}
      <section>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-sm font-semibold">Today's Process Entries</h2>
          <span className="text-xs text-[var(--muted-foreground)]">{todayEntries.length}</span>
        </div>
        {todayEntries.length === 0 ? (
          <button
            onClick={onCapture}
            className="w-full rounded-2xl border border-dashed border-[var(--border)] p-6 text-center text-sm text-[var(--muted-foreground)] transition hover:border-[var(--primary)] hover:text-[var(--primary)]"
          >
            <Plus className="mx-auto mb-2 h-5 w-5" />
            No entries yet today. Capture your first pre-trade thought.
          </button>
        ) : (
          <div className="space-y-2">
            {todayEntries.map((e) => (
              <ProcessEntryCard key={e.id} entry={e} />
            ))}
          </div>
        )}
      </section>

      {/* KPI strip — process-first ordering */}
      <section>
        <h2 className="mb-2 text-sm font-semibold">Process Snapshot</h2>
        <div className="grid grid-cols-2 gap-2">
          <Kpi label="Process Adherence" value={`${kpis.adherence}%`} hint="executed as written" tone="primary" />
          <Kpi label="Closed Trades" value={`${kpis.closedCount}`} hint={`${kpis.openCount} still open`} />
          <Kpi label="Total R" value={fmtR(kpis.totalR)} hint="across closed trades" tone={kpis.totalR >= 0 ? "primary" : "danger"} />
          <Kpi label="Win Rate" value={`${kpis.winRate}%`} hint={`${kpis.closedCount ? kpis.winRate : 0}% of closed`} />
          <Kpi label="Expectancy / trade" value={fmtMoney(kpis.expectancy)} hint="avg net P/L" tone={kpis.expectancy >= 0 ? "primary" : "danger"} />
          <Kpi label="Avg Win / Avg Loss" value={`${fmtMoney(kpis.avgWin)} / ${fmtMoney(kpis.avgLoss)}`} hint="reward vs pain" />
        </div>
      </section>

      {/* Demon finder */}
      {activeDemons.length > 0 && (
        <section>
          <div className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Flame className="h-4 w-4 text-amber-500" />
              <h2 className="text-sm font-semibold">Demon Tally</h2>
            </div>
            <span className="text-xs text-[var(--muted-foreground)]">this period</span>
          </div>
          <div className="space-y-1.5">
            {activeDemons.map((d) => (
              <div
                key={d.id}
                className={cn(
                  "flex items-center justify-between rounded-xl border p-3",
                  d.killSwitch ? "border-destructive/50 bg-destructive/10" : "border-[var(--border)] bg-[var(--card)]"
                )}
              >
                <div>
                  <p className="text-sm font-medium">{d.name}</p>
                  <p className="text-[11px] text-[var(--muted-foreground)]">
                    kill-switch at {d.killSwitchThreshold}
                    {d.lastSeen ? ` · last ${timeAgo(d.lastSeen)}` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {Array.from({ length: d.killSwitchThreshold }).map((_, i) => (
                    <div
                      key={i}
                      className={cn(
                        "h-2 w-2 rounded-full",
                        i < d.count ? "bg-destructive" : "bg-[var(--muted)]"
                      )}
                    />
                  ))}
                  <span className="ml-1 text-sm font-semibold tabular-nums">{d.count}</span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <p className="pt-2 text-center text-[11px] text-[var(--muted-foreground)]">
        Process over outcomes · probability over prediction
      </p>
    </div>
  );
}

function Kpi({
  label,
  value,
  hint,
  tone = "default",
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "default" | "primary" | "danger";
}) {
  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-3">
      <p className="text-[10px] uppercase tracking-wider text-[var(--muted-foreground)]">{label}</p>
      <p
        className={cn(
          "mt-1 text-lg font-semibold tabular-nums",
          tone === "primary" && "text-[var(--primary)]",
          tone === "danger" && "text-destructive"
        )}
      >
        {value}
      </p>
      {hint && <p className="text-[10px] text-[var(--muted-foreground)]">{hint}</p>}
    </div>
  );
}

export function ProcessEntryCard({ entry }: { entry: ProcessEntry }) {
  const emo = entry.emotionTag ? EMOTION_LOOKUP[entry.emotionTag] : null;
  const fr = entry.futureReview;
  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold">{entry.instrument}</span>
          {entry.session && (
            <span className="rounded-md bg-[var(--muted)] px-1.5 py-0.5 text-[10px] text-[var(--muted-foreground)]">
              {entry.session}
            </span>
          )}
          {entry.timeframe && (
            <span className="text-[10px] text-[var(--muted-foreground)]">{entry.timeframe}</span>
          )}
        </div>
        <span className="flex items-center gap-1 text-[10px] text-[var(--muted-foreground)]">
          <Clock className="h-3 w-3" /> {dayLabel(entry.date)}
        </span>
      </div>
      {emo && (
        <div className="mt-1.5 flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full" style={{ background: emo.color }} />
          <span className="text-[11px] text-[var(--muted-foreground)]">{emo.label}</span>
        </div>
      )}
      <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-[var(--foreground)]/90">{entry.thoughts}</p>
      {entry.screenshotDataUrl && (
        <img
          src={entry.screenshotDataUrl}
          alt="chart"
          className="mt-2 w-full rounded-lg border border-[var(--border)]"
        />
      )}
      <div className="mt-2 flex items-center justify-between">
        <span
          className={cn(
            "rounded-md px-1.5 py-0.5 text-[10px] font-medium",
            fr === "yes" && "bg-[var(--primary)]/15 text-[var(--primary)]",
            fr === "no" && "bg-destructive/15 text-destructive",
            fr === "unsure" && "bg-amber-500/15 text-amber-400"
          )}
        >
          {fr === "yes" ? "Would repeat" : fr === "no" ? "Forcing it" : "Not sure"}
        </span>
        {entry.declarationSigned && (
          <span className="text-[10px] text-[var(--muted-foreground)]">signed {entry.signature ?? ""}</span>
        )}
      </div>
    </div>
  );
}
