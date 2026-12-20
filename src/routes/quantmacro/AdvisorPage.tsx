"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";

interface GateWindow {
  currency: string;
  event: string;
  start_utc: string;
  end_utc: string;
  tier: string;
  tier_source?: "measured" | "keyword";
  digest_state: string;
  drift_1d_pct?: number | null;
  drift_5d_pct?: number | null;
  drift_n?: number | null;
}

interface PairDriftScore {
  pair: string;
  tier: string;
  drift_1d_pct: number | null;
  drift_5d_pct: number | null;
  n: number;
  confidence: string;
  events: string[];
}

interface GateRegimeV2 {
  policy_stance: string;
  inflation_trend: string;
  labour_trend: string;
  p_bear: number | null;
  asof: string;
}

interface GateJson {
  date: string;
  generated_at_utc: string;
  regime: string;
  regime_v2?: GateRegimeV2 | null;
  decisions: Record<string, string>;
  event_risk_windows_utc: GateWindow[];
  digest_state: string;
  prop_blackout_active: boolean;
  prop_blackout_minutes: number;
  surprise_kind?: "consensus" | "proxy" | "none";
  direction_states: Record<string, { stance: string; evidence: string }>;
  pair_drift_scores?: Record<string, PairDriftScore>;
}

interface AdvisorAlert {
  id: string;
  kind: string;
  title: string;
  message: string;
  createdAt: string;
}

interface AdvisorPayload {
  gate: GateJson;
  alerts: AdvisorAlert[];
}

interface StoredReactionRow {
  pair: string;
  family: string;
  tier: string;
  n: number;
  drift1dPct: number | null;
  drift5dPct: number | null;
  signConsistency: number | null;
  whipsawRangePct: number | null;
  confidence: string;
  measuredAt: string;
}

interface StoredReactionGroup {
  eventCode: string;
  surpriseKind: string;
  rows: StoredReactionRow[];
}

interface AllReactionsPayload {
  groups: StoredReactionGroup[];
  total: number;
  error?: string;
}

const decisionClass: Record<string, string> = {
  TRADE: "border-emerald-500/60 text-emerald-700 dark:text-emerald-400",
  REDUCE_SIZE: "border-amber-500/60 text-amber-600 dark:text-amber-400",
  STAND_ASIDE: "border-red-500/60 text-red-700 dark:text-red-400",
};

function fmtPct(x: number | null | undefined): string {
  if (x == null) return "—";
  return `${x > 0 ? "+" : ""}${x.toFixed(2)}%`;
}

function fmtUtc(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 16)} UTC`;
}

export function AdvisorPage() {
  const [data, setData] = useState<AdvisorPayload | null>(null);
  const [allReactions, setAllReactions] = useState<AllReactionsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [stateCcy, setStateCcy] = useState("USD");
  const [stateStance, setStateStance] = useState("neutral");
  const [stateEvidence, setStateEvidence] = useState("");
  const [savingState, setSavingState] = useState(false);
  const [stateMsg, setStateMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/quant-macro/advisor", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as AdvisorPayload;
      setData(json);
      // All stored reactions: nice-to-have, never blocks the gate view.
      try {
        const ares = await fetch("/api/quant-macro/all-reactions", { cache: "no-store" });
        if (ares.ok) setAllReactions((await ares.json()) as AllReactionsPayload);
      } catch {
        setAllReactions(null);
      }
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not load advisor data");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveState(e: React.FormEvent) {
    e.preventDefault();
    setSavingState(true);
    setStateMsg(null);
    try {
      const res = await fetch("/api/quant-macro/direction-state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currency: stateCcy,
          stance: stateStance,
          evidence: stateEvidence,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`);
      setStateEvidence("");
      await load();
    } catch (err: unknown) {
      setStateMsg(err instanceof Error ? err.message : "Could not save state");
    } finally {
      setSavingState(false);
    }
  }

  if (loading && !data) {
    return (
      <div className="flex h-[40vh] items-center justify-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading advisor gate...
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="rounded-lg border border-red-500/40 p-4 text-sm">
        <div className="font-medium text-red-700 dark:text-red-400">Advisor data failed</div>
        <div className="mt-1 text-muted-foreground">{error}</div>
        <button
          onClick={() => void load()}
          className="mt-3 inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs"
        >
          <RefreshCw className="h-3 w-3" /> Try again
        </button>
      </div>
    );
  }

  if (!data) return null;
  const { gate, alerts } = data;
  const decisions = Object.entries(gate.decisions);
  const states = Object.entries(gate.direction_states);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Macro Advisor Gate</h2>
          <p className="text-sm text-muted-foreground">
            Engine numbers only. Alerts and notes are context. They do not place trades.
          </p>
        </div>
        <button
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs disabled:opacity-50"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} /> Refresh
        </button>
      </div>

      {error && (
        <div className="rounded-md border border-amber-500/40 p-2 text-xs text-amber-700 dark:text-amber-400">
          Last refresh failed: {error}
        </div>
      )}

      {/* Gate summary */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border p-3">
          <div className="text-xs uppercase text-muted-foreground">Regime</div>
          <div className="mt-1 font-medium">{gate.regime}</div>
          {gate.regime_v2 && (
            <div className="mt-1 text-[11px] text-muted-foreground">
              Bear probability: {gate.regime_v2.p_bear ?? "—"} · as of {gate.regime_v2.asof}
            </div>
          )}
        </div>
        <div className="rounded-lg border p-3">
          <div className="text-xs uppercase text-muted-foreground">Digest state</div>
          <div className="mt-1 font-medium">{gate.digest_state}</div>
        </div>
        <div className="rounded-lg border p-3">
          <div className="text-xs uppercase text-muted-foreground">Prop blackout</div>
          <div className="mt-1 font-medium">
            {gate.prop_blackout_active ? "ACTIVE" : "Off"} ({gate.prop_blackout_minutes} min)
          </div>
        </div>
        <div className="rounded-lg border p-3">
          <div className="text-xs uppercase text-muted-foreground">Gate time</div>
          <div className="mt-1 font-medium">{fmtUtc(gate.generated_at_utc)}</div>
          <div className="mt-1 text-[11px] text-muted-foreground">
            Reaction bucket:{" "}
            {gate.surprise_kind === "consensus"
              ? "consensus (logged forecasts)"
              : gate.surprise_kind === "proxy"
                ? "proxy (rolling-mean expectation — no consensus rows yet)"
                : "none yet (keyword tiers only)"}
          </div>
        </div>
      </div>

      {/* Decisions per currency */}
      <section className="rounded-lg border p-4">
        <h3 className="text-sm font-semibold">Decisions</h3>
        {decisions.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            No high-impact currency in the current window. Gate is TRADE.
          </p>
        ) : (
          <div className="mt-3 flex flex-wrap gap-2">
            {decisions.map(([ccy, decision]) => (
              <span
                key={ccy}
                className={`rounded-md border px-2 py-1 text-xs font-medium ${
                  decisionClass[decision] ?? "border-border text-muted-foreground"
                }`}
              >
                {ccy}: {decision}
              </span>
            ))}
          </div>
        )}
      </section>

      {/* Event risk windows */}
      <section className="rounded-lg border p-4">
        <h3 className="text-sm font-semibold">Event risk windows (UTC)</h3>
        {gate.event_risk_windows_utc.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">No high-impact event windows in the next 24 hours.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="py-1 pr-3">Currency</th>
                  <th className="py-1 pr-3">Event</th>
                  <th className="py-1 pr-3">Start</th>
                  <th className="py-1 pr-3">End</th>
                  <th className="py-1 pr-3">Tier</th>
                  <th className="py-1 pr-3">Drift +1d / +5d</th>
                  <th className="py-1">Digest</th>
                </tr>
              </thead>
              <tbody>
                {gate.event_risk_windows_utc.map((w, i) => (
                  <tr key={`${w.currency}-${w.event}-${i}`} className="border-t">
                    <td className="py-1 pr-3 font-medium">{w.currency}</td>
                    <td className="py-1 pr-3">{w.event}</td>
                    <td className="py-1 pr-3">{fmtUtc(w.start_utc)}</td>
                    <td className="py-1 pr-3">{fmtUtc(w.end_utc)}</td>
                    <td className="py-1 pr-3">
                      {w.tier}
                      <span className="ml-1 text-[10px] text-muted-foreground">
                        {w.tier_source === "measured" ? "measured" : "keyword"}
                      </span>
                    </td>
                    <td className="py-1 pr-3">
                      {fmtPct(w.drift_1d_pct)} / {fmtPct(w.drift_5d_pct)}
                      {w.drift_n ? (
                        <span className="ml-1 text-[10px] text-muted-foreground">n={w.drift_n}</span>
                      ) : null}
                    </td>
                    <td className="py-1">{w.digest_state}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Measured drift per pair */}
      <section className="rounded-lg border p-4">
        <h3 className="text-sm font-semibold">Measured drift per pair</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          From the logged reactions, not from event names. Mean move after the release day.
        </p>
        {Object.keys(gate.pair_drift_scores ?? {}).length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            No measured reaction for the events in the current window. The daily job fills this table.
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="py-1 pr-3">Pair</th>
                  <th className="py-1 pr-3">Strongest tier</th>
                  <th className="py-1 pr-3">Drift +1d</th>
                  <th className="py-1 pr-3">Drift +5d</th>
                  <th className="py-1 pr-3">n</th>
                  <th className="py-1">Events</th>
                </tr>
              </thead>
              <tbody>
                {Object.values(gate.pair_drift_scores ?? {}).map((s) => (
                  <tr key={s.pair} className="border-t">
                    <td className="py-1 pr-3 font-medium">{s.pair}</td>
                    <td className="py-1 pr-3">{s.tier}</td>
                    <td className="py-1 pr-3">{fmtPct(s.drift_1d_pct)}</td>
                    <td className="py-1 pr-3">{fmtPct(s.drift_5d_pct)}</td>
                    <td className="py-1 pr-3">{s.n}</td>
                    <td className="py-1 text-muted-foreground">{s.events.join(", ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* All stored measured reactions (even outside the 24h window) */}
      <section className="rounded-lg border p-4">
        <h3 className="text-sm font-semibold">All stored measured reactions</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Every row in the reaction store, grouped by event and surprise bucket.
          Consensus and proxy are never pooled. The daily job refreshes these.
        </p>
        {!allReactions || allReactions.total === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            No stored reactions yet. The daily job fills this table once logged
            events have actuals and bars behind them.
            {allReactions?.error ? (
              <span className="text-red-600 dark:text-red-400"> ({allReactions.error})</span>
            ) : null}
          </p>
        ) : (
          <div className="mt-3 space-y-4">
            {allReactions.groups.map((g) => (
              <div key={`${g.eventCode}|${g.surpriseKind}`}>
                <div className="text-xs font-medium">
                  {g.eventCode}{" "}
                  <span
                    className={`ml-1 rounded border px-1 py-px text-[10px] ${
                      g.surpriseKind === "proxy"
                        ? "border-amber-500/60 text-amber-600 dark:text-amber-400"
                        : "border-emerald-500/60 text-emerald-700 dark:text-emerald-400"
                    }`}
                  >
                    {g.surpriseKind}
                  </span>
                </div>
                <div className="mt-1 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="text-muted-foreground">
                      <tr>
                        <th className="py-1 pr-3">Pair</th>
                        <th className="py-1 pr-3">Tier</th>
                        <th className="py-1 pr-3">Drift +1d</th>
                        <th className="py-1 pr-3">Drift +5d</th>
                        <th className="py-1 pr-3">Sign consistency</th>
                        <th className="py-1">n / Confidence</th>
                      </tr>
                    </thead>
                    <tbody>
                      {g.rows.map((r) => (
                        <tr key={`${g.eventCode}|${g.surpriseKind}|${r.pair}`} className="border-t">
                          <td className="py-1 pr-3 font-medium">{r.pair}</td>
                          <td className="py-1 pr-3">{r.tier}</td>
                          <td className="py-1 pr-3">{fmtPct(r.drift1dPct)}</td>
                          <td className="py-1 pr-3">{fmtPct(r.drift5dPct)}</td>
                          <td className="py-1 pr-3">
                            {r.signConsistency != null ? `${Math.round(r.signConsistency * 100)}%` : "—"}
                          </td>
                          <td className="py-1">
                            {r.n} / {r.confidence}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Direction states */}
      <section className="rounded-lg border p-4">
        <h3 className="text-sm font-semibold">Direction states</h3>
        {states.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">No direction state set yet.</p>
        ) : (
          <ul className="mt-2 space-y-1 text-sm">
            {states.map(([ccy, st]) => (
              <li key={ccy}>
                <span className="font-medium">
                  {ccy} {st.stance}
                </span>
                <span className="text-muted-foreground"> — {st.evidence}</span>
              </li>
            ))}
          </ul>
        )}
        <form onSubmit={(e) => void saveState(e)} className="mt-4 flex flex-wrap items-end gap-2 border-t pt-3">
          <label className="text-xs text-muted-foreground">
            Currency
            <select
              value={stateCcy}
              onChange={(e) => setStateCcy(e.target.value)}
              className="ml-1 rounded-md border bg-transparent px-1.5 py-1 text-xs text-foreground"
            >
              {["USD", "EUR", "GBP", "JPY", "AUD", "CHF", "CAD", "NZD"].map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </label>
          <label className="text-xs text-muted-foreground">
            Stance
            <select
              value={stateStance}
              onChange={(e) => setStateStance(e.target.value)}
              className="ml-1 rounded-md border bg-transparent px-1.5 py-1 text-xs text-foreground"
            >
              {["hawkish", "neutral", "dovish"].map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </label>
          <label className="min-w-[180px] flex-1 text-xs text-muted-foreground">
            Evidence
            <input
              value={stateEvidence}
              onChange={(e) => setStateEvidence(e.target.value)}
              placeholder="For example: FOMC statement, 18 Dec"
              className="ml-1 w-full rounded-md border bg-transparent px-1.5 py-1 text-xs text-foreground"
            />
          </label>
          <button
            type="submit"
            disabled={savingState}
            className="rounded-md border px-2 py-1 text-xs disabled:opacity-50"
          >
            {savingState ? "Saving..." : "Set state"}
          </button>
        </form>
        {stateMsg && (
          <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">{stateMsg}</p>
        )}
      </section>

      {/* Recent notes and alerts */}
      <section className="rounded-lg border p-4">
        <h3 className="text-sm font-semibold">Advisor notes and alerts</h3>
        {alerts.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            No notes or alerts yet. The daily and weekly jobs write them here.
          </p>
        ) : (
          <ul className="mt-3 space-y-3">
            {alerts.map((a) => (
              <li key={a.id} className="rounded-md border p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-sm font-medium">{a.title}</span>
                  <span className="text-[11px] text-muted-foreground">{fmtUtc(a.createdAt)}</span>
                </div>
                <div className="mt-1 text-[11px] uppercase text-muted-foreground">{a.kind}</div>
                <pre className="mt-2 whitespace-pre-wrap font-sans text-xs">{a.message}</pre>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
