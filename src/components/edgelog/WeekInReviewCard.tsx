"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";

// The short week-in-review form. Same form the bot sends with `weekend` every
// Friday, with this week's numbers filled in. Answers are saved per trade:
//   • plan followed? → Trade.executedAsWritten
//   • what went wrong → Trade.deviations
//   • behaviour / fix → WeekendReview.behaviour / fixNextWeek
//
// The arrows move the window one week back or forward, so a week with no
// trades is never a dead end: you can always look at the week that has them.

interface WeekLine {
  id: string;
  ticket: number;
  label: string;
  r: number | null;
  forced: boolean;
  plan: boolean | null;
  error: string | null;
}

interface WeekStats {
  from: string;
  to: string;
  trades: number;
  wins: number;
  losses: number;
  totalR: number;
  graded: number;
  rulesBroken: number;
  forced: number;
  forcedR: number;
}

function fmtR(r: number | null | undefined) {
  if (r == null) return "—";
  return `${r > 0 ? "+" : ""}${r.toFixed(2)}R`;
}

function shiftWeek(weekStart: string, weeks: number): string {
  const d = new Date(`${weekStart}T00:00:00.000Z`);
  return new Date(d.getTime() + weeks * 7 * 86400000).toISOString().slice(0, 10);
}

export function WeekInReviewCard() {
  const [stats, setStats] = useState<WeekStats | null>(null);
  const [lines, setLines] = useState<WeekLine[]>([]);
  const [behaviour, setBehaviour] = useState("");
  const [fixNextWeek, setFixNextWeek] = useState("");
  const [saving, setSaving] = useState(false);
  const [savedNote, setSavedNote] = useState<string | null>(null);
  // null = this week. A YYYY-MM-DD (a Monday) = the week you picked.
  const [week, setWeek] = useState<string | null>(null);
  const [emptyNote, setEmptyNote] = useState<string | null>(null);
  const { toast } = useToast();

  const load = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/edgelog/week-review${week ? `?week=${week}` : ""}`,
        { cache: "no-store" }
      );
      if (!res.ok) return;
      const d = await res.json();
      setStats(d.stats ?? null);
      setLines(d.stats?.lines ?? []);
      setEmptyNote(d.empty ?? null);
      setBehaviour(d.review?.behaviour ?? "");
      setFixNextWeek(d.review?.fixNextWeek ?? "");
      setSavedNote(
        d.review ? `Saved ${new Date(d.review.updatedAt ?? d.review.createdAt).toLocaleString()}` : null
      );
    } catch {
      // leave the card empty — the rest of the page still works
    }
  }, [week]);

  useEffect(() => { load(); }, [load]);

  async function patchTrade(id: string, data: Record<string, unknown>) {
    const res = await fetch(`/api/edgelog/trades/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, ...data }),
    });
    if (!res.ok) {
      toast({ title: "Could not save that trade.", duration: 2500 });
      return false;
    }
    return true;
  }

  async function setPlan(line: WeekLine, value: boolean) {
    const before = line.plan;
    setLines((prev) => prev.map((l) => (l.id === line.id ? { ...l, plan: value } : l)));
    const ok = await patchTrade(line.id, { executedAsWritten: value });
    if (!ok) {
      setLines((prev) => prev.map((l) => (l.id === line.id ? { ...l, plan: before } : l)));
      return;
    }
    void load();
  }

  async function saveError(line: WeekLine, text: string) {
    const next = text.trim();
    if (next === (line.error ?? "")) return;
    setLines((prev) => prev.map((l) => (l.id === line.id ? { ...l, error: next || null } : l)));
    await patchTrade(line.id, { deviations: next || null });
  }

  async function saveWeek() {
    if (!stats) return;
    setSaving(true);
    try {
      const res = await fetch("/api/edgelog/weekend-reviews", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          weekOf: `${stats.from}T00:00:00.000Z`,
          behaviour,
          fixNextWeek,
        }),
      });
      if (res.ok) {
        toast({ title: "Week review saved.", duration: 2500 });
        setSavedNote(`Saved ${new Date().toLocaleString()}`);
        void load();
        window.dispatchEvent(new Event("weekend-review-saved"));
      } else {
        toast({ title: "Could not save the week review.", duration: 2500 });
      }
    } finally {
      setSaving(false);
    }
  }

  const mono = { fontFamily: "var(--font-geist-mono)" } as const;

  return (
    <div style={{ border: "1px solid var(--rule)", background: "var(--paper)", marginBottom: 20 }}>
      <div style={{
        display: "flex", justifyContent: "space-between", alignItems: "baseline",
        gap: 12, padding: "12px 16px", borderBottom: "1px solid var(--rule)",
      }}>
        <div>
          <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text-1)" }}>Week in review</div>
          <div style={{ ...mono, fontSize: 11, color: "var(--text-3)", marginTop: 2 }}>
            {stats ? `${stats.from} to ${stats.to}` : "loading…"}
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <button
            onClick={() => setWeek(stats ? shiftWeek(stats.from, -1) : null)}
            aria-label="Previous week"
            style={navBtn}
          >
            ‹
          </button>
          <button onClick={() => setWeek(null)} style={{ ...navBtn, width: "auto", padding: "0 8px" }}>
            this week
          </button>
          <button
            onClick={() => setWeek(stats ? shiftWeek(stats.from, 1) : null)}
            aria-label="Next week"
            style={navBtn}
          >
            ›
          </button>
        </div>
      </div>

      {stats && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, padding: "10px 16px", borderBottom: "1px solid var(--rule)" }}>
          <Pill label="trades" value={String(stats.trades)} />
          <Pill label="total R" value={fmtR(stats.totalR)} />
          <Pill label="wins" value={String(stats.wins)} />
          <Pill label="losses" value={String(stats.losses)} />
          <Pill
            label="rules broken"
            value={stats.graded > 0 ? `${stats.rulesBroken} of ${stats.graded}` : "none marked"}
          />
          {stats.forced > 0 && <Pill label="forced" value={`${stats.forced} (${fmtR(stats.forcedR)})`} />}
        </div>
      )}

      <div style={{ padding: "12px 16px" }}>
        <p style={{ fontSize: 11, color: "var(--text-3)", marginBottom: 10 }}>
          Was the plan followed on each trade? No = a rule broke, even if it made money.
        </p>

        {lines.length === 0 && (
          <p style={{ fontSize: 12, color: "var(--text-3)", margin: 0 }}>
            {emptyNote ?? "No trades in this week."}
          </p>
        )}

        {lines.map((l, i) => (
          <div key={l.id} style={{
            display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10,
            padding: "8px 0", borderTop: i === 0 ? "none" : "1px solid var(--rule)",
          }}>
            <span style={{ ...mono, fontSize: 12, fontWeight: 600, color: "var(--text-1)", minWidth: 150 }}>
              {l.label} · {fmtR(l.r)}
            </span>
            {l.forced && (
              <span style={{
                fontSize: 9, padding: "2px 6px", border: "1px solid var(--gold)",
                color: "var(--gold)", background: "var(--gold-soft)",
              }}>FORCED</span>
            )}
            <div style={{ display: "flex", gap: 6 }}>
              {[true, false].map((v) => (
                <button
                  key={String(v)}
                  onClick={() => setPlan(l, v)}
                  aria-pressed={l.plan === v}
                  style={{
                    fontSize: 11, padding: "4px 10px", cursor: "pointer",
                    border: `1px solid ${l.plan === v ? (v ? "var(--green)" : "var(--red)") : "var(--rule)"}`,
                    color: l.plan === v ? (v ? "var(--green)" : "var(--red)") : "var(--text-2)",
                    background: l.plan === v ? (v ? "var(--green-soft)" : "var(--red-soft)") : "transparent",
                  }}
                >
                  {v ? "Yes" : "No"}
                </button>
              ))}
            </div>
            <input
              defaultValue={l.error ?? ""}
              onBlur={(e) => saveError(l, e.target.value)}
              placeholder="What went wrong?"
              style={{
                flex: "1 1 180px", minWidth: 140, fontSize: 11, padding: "5px 8px",
                background: "var(--paper-2)", border: "1px solid var(--rule)",
                color: "var(--text-1)", fontFamily: "inherit",
              }}
            />
          </div>
        ))}
      </div>

      <div style={{ padding: "0 16px 16px" }}>
        <label style={{ display: "block", fontSize: 11, color: "var(--text-3)", marginBottom: 4 }}>
          Behaviour — the one pattern I saw most
        </label>
        <Textarea
          value={behaviour}
          onChange={(e) => setBehaviour(e.target.value)}
          rows={2}
          placeholder="e.g. I closed trades before the plan said to."
          style={{ background: "var(--paper-2)", borderRadius: 0, resize: "none" }}
        />
        <label style={{ display: "block", fontSize: 11, color: "var(--text-3)", margin: "10px 0 4px" }}>
          Fix for next week — one rule, with a clear check
        </label>
        <Textarea
          value={fixNextWeek}
          onChange={(e) => setFixNextWeek(e.target.value)}
          rows={2}
          placeholder="e.g. I will not watch a trade after entry. I check only at +2R."
          style={{ background: "var(--paper-2)", borderRadius: 0, resize: "none" }}
        />
        <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 12 }}>
          <Button
            onClick={saveWeek}
            disabled={saving || !stats}
            style={{
              borderRadius: 0, background: "var(--green)", color: "var(--paper)",
              opacity: saving || !stats ? 0.4 : 1,
            }}
          >
            {saving ? "Saving…" : "Save week review"}
          </Button>
          {savedNote && <span style={{ fontSize: 11, color: "var(--text-3)" }}>{savedNote}</span>}
        </div>
      </div>
    </div>
  );
}

const navBtn: React.CSSProperties = {
  width: 26, height: 24, display: "flex", alignItems: "center", justifyContent: "center",
  border: "1px solid var(--rule)", background: "var(--paper-2)", color: "var(--text-2)",
  fontSize: 12, cursor: "pointer", borderRadius: 0,
};

function Pill({ label, value }: { label: string; value: string }) {
  return (
    <span style={{
      display: "flex", alignItems: "baseline", gap: 6,
      padding: "4px 8px", border: "1px solid var(--rule)", background: "var(--paper-2)",
    }}>
      <span style={{ fontSize: 9, textTransform: "uppercase", letterSpacing: 0.4, color: "var(--text-3)" }}>{label}</span>
      <span style={{ fontFamily: "var(--font-geist-mono)", fontSize: 12, fontWeight: 700, color: "var(--text-1)" }}>{value}</span>
    </span>
  );
}

export default WeekInReviewCard;
