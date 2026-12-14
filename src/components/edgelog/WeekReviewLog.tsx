"use client";

// WeekReviewLog — the saved week reviews, newest first.
//
// This is the part that was missing: after you save a review, you could not
// see it anywhere except by reloading the form. Now every saved week shows as
// its own block: "week of this date to this date", the numbers, and what you
// wrote.

import { useCallback, useEffect, useState } from "react";

interface Review {
  id: string;
  weekOf: string;
  tradesCount: number;
  totalR: number;
  adherencePct: number;
  beliefsJson: string;
  otherBeliefs: string | null;
  thoughtPatterns: string | null;
  beliefsBehind: string | null;
  doNextWeek: string | null;
  stopNextWeek: string | null;
  pauseDecision: string;
  noteToSelf: string | null;
  recurringDemons: string | null;
  behaviour: string | null;
  fixNextWeek: string | null;
  createdAt: string;
  updatedAt?: string;
}

const PAUSE_LABEL: Record<string, string> = {
  continue: "Continue live",
  "pause-live": "Pause live",
  "return-to-backtest": "Back to backtest",
};

function day(iso: string): string {
  return iso.slice(0, 10);
}

function weekEnd(weekOf: string): string {
  const d = new Date(weekOf);
  return new Date(d.getTime() + 6 * 86400000).toISOString().slice(0, 10);
}

function parseList(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}

function Row({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null;
  return (
    <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
      <span style={{ fontSize: 10, textTransform: "uppercase", letterSpacing: 0.4, color: "var(--text-3)", minWidth: 96, paddingTop: 2 }}>
        {label}
      </span>
      <span style={{ fontSize: 12, color: "var(--text-2)", lineHeight: 1.45, whiteSpace: "pre-wrap" }}>{value}</span>
    </div>
  );
}

export function WeekReviewLog() {
  const [reviews, setReviews] = useState<Review[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/edgelog/weekend-reviews", { cache: "no-store" });
      if (!res.ok) {
        setError(`Could not read the saved reviews (HTTP ${res.status}).`);
        return;
      }
      const d = await res.json();
      setReviews(d.reviews ?? []);
      setError(null);
    } catch {
      setError("Could not read the saved reviews.");
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // A save on this page (short card or long form) reloads the list.
  useEffect(() => {
    const onSaved = () => { void load(); };
    window.addEventListener("weekend-review-saved", onSaved);
    return () => window.removeEventListener("weekend-review-saved", onSaved);
  }, [load]);

  const mono = { fontFamily: "var(--font-geist-mono)" } as const;

  return (
    <div style={{ marginBottom: 20 }}>
      <h3 style={{ fontSize: 13, fontWeight: 600, color: "var(--text-1)", marginBottom: 10 }}>
        Saved week reviews {reviews.length > 0 && <span style={{ color: "var(--text-3)" }}>({reviews.length})</span>}
      </h3>

      {error && <p style={{ fontSize: 12, color: "var(--red)" }}>{error}</p>}

      {!error && reviews.length === 0 && (
        <p style={{ fontSize: 12, color: "var(--text-3)" }}>
          Nothing saved yet. Save the form above, or send <code style={mono}>weekend &lt;your note&gt;</code> to the bot.
        </p>
      )}

      {reviews.map((r) => {
        const beliefs = [...parseList(r.beliefsJson), r.otherBeliefs ?? ""].filter(Boolean);
        const demons = parseList(r.recurringDemons);
        return (
          <div key={r.id} style={{ border: "1px solid var(--rule)", background: "var(--paper)", marginBottom: 10 }}>
            <div style={{
              display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12,
              padding: "10px 14px", borderBottom: "1px solid var(--rule)", background: "var(--paper-2)",
            }}>
              <div>
                <div style={{ ...mono, fontSize: 12, fontWeight: 700, color: "var(--text-1)" }}>
                  Week of {day(r.weekOf)} to {weekEnd(r.weekOf)}
                </div>
                <div style={{ fontSize: 10, color: "var(--text-3)", marginTop: 2 }}>
                  saved {new Date(r.updatedAt ?? r.createdAt).toLocaleString()}
                </div>
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, justifyContent: "flex-end" }}>
                <Tag>{r.tradesCount} trades</Tag>
                <Tag>{r.totalR > 0 ? "+" : ""}{r.totalR}R</Tag>
                <Tag>{r.adherencePct}% adhered</Tag>
                <Tag>{PAUSE_LABEL[r.pauseDecision] ?? r.pauseDecision}</Tag>
              </div>
            </div>
            <div style={{ padding: "8px 14px 12px" }}>
              <Row label="Behaviour" value={r.behaviour} />
              <Row label="Fix" value={r.fixNextWeek} />
              <Row label="Do next" value={r.doNextWeek} />
              <Row label="Stop next" value={r.stopNextWeek} />
              <Row label="Patterns" value={r.thoughtPatterns} />
              <Row label="Behind it" value={r.beliefsBehind} />
              <Row label="Beliefs" value={beliefs.length ? beliefs.join(" · ") : null} />
              <Row label="Demons" value={demons.length ? demons.join(" · ") : null} />
              <Row label="Note" value={r.noteToSelf} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Tag({ children }: { children: React.ReactNode }) {
  return (
    <span style={{
      fontSize: 10, padding: "2px 7px", border: "1px solid var(--rule)",
      background: "var(--paper)", color: "var(--text-2)",
      fontFamily: "var(--font-geist-mono)",
    }}>{children}</span>
  );
}

export default WeekReviewLog;
