"use client";

// GuidedBriefPage — pseudo-Level-4 analyst mode for a trader who does not
// (yet) read macro fluently. One plain-English view per day, a 7-link
// scorecard with teach-me expanders, hard safety gates, journal-synced
// sizing, a saveable daily call with outcome track record, and the
// Sunday-prep checklist (MacroTrench) as a tickable wizard.
// Guidance only — the final decision and order placement stay with the user.

import { useEffect, useState } from "react";
import { Loader2, CheckCircle2, XCircle, HelpCircle, Volume2, Square, RefreshCw } from "lucide-react";
import { PipelineHealthStrip } from "@/components/quantmacro/pipeline-health-strip";
import type { GuidedThesis } from "@/lib/quant-macro/guided-thesis";
import { cn } from "@/lib/utils";

interface GuidedResponse {
  live: GuidedThesis;
  savedToday: { id: string; dateKey: string; decision: string; pair: string | null; direction: string | null; confidence: string; cronCreated?: boolean } | null;
  history: Array<{
    id: string;
    dateKey: string;
    decision: string;
    pair: string | null;
    direction: string | null;
    confidence: string;
    entry: number | null;
    stop: number | null;
    target: number | null;
    outcome: { status: string; rMultiple: number | null; daysObserved: number };
  }>;
  stats: {
    calls: number;
    tradeCalls: number;
    standAside: number;
    resolved: number;
    wins: number;
    hitRatePct: number | null;
    avgR: number | null;
    shadowEquity?: number;
    shadowCurve?: Array<{ dateKey: string; equity: number }>;
  };
  cotStale?: { asof: string | null; ageDays: number | null; stale: boolean };
  snapshotInfo?: { at: string | null; source: string; ageHours: number | null; stale: boolean };
  todaysEvents?: Array<{ time: string; currency: string; event: string; importance: string; forecast: string; previous: string; actual?: string }>;
  changes?: Array<{ label: string; from: string; to: string }>;
  previousAt?: string | null;
  riskSettings: { equity: number; riskPct: number; riskUsd: number; source: string };
}

const LEARN_MODULE_BY_LINK: Record<string, number> = {
  growth: 4,
  inflation: 3,
  policy: 2,
  rates: 3,
  risk: 11,
  positioning: 5,
  price: 6,
};

const GLOSSARY: Array<{ term: string; text: string }> = [
  {
    term: "Rate differential",
    text: "How much more (or less) cash pays in one currency versus another. Money flows toward higher pay, all else equal — that gravity is called carry.",
  },
  {
    term: "Implied path (SOFR proxy)",
    text: "Market prices for future short-term rates, read from CME futures in this app (free, delayed). If deferred contracts price higher rates, hikes are expected — that expectation moves currencies before the central bank acts.",
  },
  {
    term: "COT positioning",
    text: "The weekly US report of who holds what (big funds vs commercials). If everyone is already on one side, nobody is left to buy — crowded trades reverse fast.",
  },
  {
    term: "Auction acceptance",
    text: "Price pushing beyond an old level only counts if it stays there with time (and volume on futures). A quick poke and snap-back is rejection — the market voted no.",
  },
  {
    term: "Inflation surprise",
    text: "Markets react to the difference between the print and the forecast, not the headline level. A hot surprise usually means tighter policy is expected; a cool one, easier policy.",
  },
];

function mondayKey(d = new Date()): string {
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() + diff);
  // Format from the local calendar date. toISOString() would shift to the
  // previous day in UTC+ timezones.
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${monday.getFullYear()}-${pad(monday.getMonth() + 1)}-${pad(monday.getDate())}`;
}

const verdictCls: Record<string, string> = {
  supports: "border-emerald-500/40 text-emerald-700 dark:text-emerald-400",
  against: "border-red-500/40 text-red-600 dark:text-red-400",
  unclear: "border-border text-muted-foreground",
};

export function GuidedBriefPage() {
  const [data, setData] = useState<GuidedResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [loggingTrade, setLoggingTrade] = useState(false);
  const [showTicketForm, setShowTicketForm] = useState(false);
  const [ticketInput, setTicketInput] = useState("");
  const [logMsg, setLogMsg] = useState<string | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [watch, setWatch] = useState<{ price: number | null; since: number | null; accepted: boolean }>({
    price: null,
    since: null,
    accepted: false,
  });
  const [refreshMsg, setRefreshMsg] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(false);
    try {
      const res = await fetch("/api/quant-macro/guided", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setData((await res.json()) as GuidedResponse);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  async function refreshMacro() {
    setRefreshing(true);
    setRefreshMsg(null);
    try {
      const res = await fetch("/api/quant-macro/run-macro", { method: "POST" });
      const j = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; regime?: string; message?: string } | null;
      if (!res.ok || !j?.ok) {
        throw new Error(j?.error || `HTTP ${res.status}`);
      }
      setRefreshMsg(`Macro data refreshed${j.regime ? ` — regime ${j.regime}` : ""}. Reloading brief…`);
      await load();
    } catch (e) {
      setRefreshMsg(`Refresh failed: ${e instanceof Error ? e.message : "unknown error"}`);
    } finally {
      setRefreshing(false);
    }
  }

  // Intraday acceptance watcher: poll the pair's live quote while this
  // page is open; "accepted" = price beyond the trigger for 60s+.
  useEffect(() => {
    const card = data?.live?.decision === "guided_trade" ? data.live.card : null;
    if (!card) {
      setWatch({ price: null, since: null, accepted: false });
      return;
    }
    const sym = card.pair.replace("/", "");
    const trigger = Number(card.trigger);
    const isLong = card.direction === "Long";
    let cancelled = false;
    let since: number | null = null;
    const poll = async () => {
      try {
        const r = await fetch(`/api/market/quotes?symbols=${encodeURIComponent(sym)}`, { cache: "no-store" });
        if (!r.ok) return;
        const j = (await r.json()) as { quotes?: Array<{ symbol?: string; price?: number }> };
        // The quotes endpoint returns the full catalogue (symbols= is
        // ignored) — match by symbol, never by position.
        const price = Number(j?.quotes?.find((q) => q.symbol === sym)?.price);
        if (!Number.isFinite(price) || cancelled) return;
        const beyond = isLong ? price >= trigger : price <= trigger;
        if (beyond) {
          if (since == null) since = Date.now();
        } else {
          since = null;
        }
        setWatch({ price, since, accepted: since != null && Date.now() - since >= 60_000 });
      } catch {
        // transient quote failure — next poll retries
      }
    };
    void poll();
    const id = setInterval(poll, 30000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [data]);

  useEffect(() => {
    load();
    try {
      const raw = window.localStorage.getItem(`guided-sunday:${mondayKey()}`);
      if (raw) setChecked(JSON.parse(raw) as Record<string, boolean>);
    } catch {
      // storage unavailable — wizard still works in-memory
    }
  }, []);

  const toggleCheck = (key: string) => {
    setChecked((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        window.localStorage.setItem(`guided-sunday:${mondayKey()}`, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const saveToday = async () => {
    setSaving(true);
    setSaveMsg(null);
    try {
      const res = await fetch("/api/quant-macro/guided", { method: "POST" });
      const body = (await res.json().catch(() => ({}))) as { alreadySaved?: boolean; error?: string };
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      setSaveMsg(body.alreadySaved ? "Today's call was already saved — the first call of the day counts." : "Today's call saved. It will be scored against real prices over the next 5–20 days.");
      await load();
    } catch (e) {
      setSaveMsg(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const logGuidedTrade = async () => {
    const card = data?.live?.card;
    if (!card) return;
    let brokerTicket: number | undefined;
    const rawTicket = ticketInput.trim();
    if (showTicketForm && rawTicket) {
      const n = Number(rawTicket);
      if (!Number.isInteger(n) || n < 1000) {
        setLogMsg("Broker ticket must be a number of at least 1000 — or leave it blank to log unverified.");
        return;
      }
      brokerTicket = n;
    }
    setLoggingTrade(true);
    setLogMsg(null);
    try {
      const res = await fetch("/api/edgelog/trades", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol: card.pair.replace("/", ""),
          direction: card.direction === "Long" ? "buy" : "sell",
          lots: card.size.lots ?? 0.01,
          entry: card.trigger,
          sl: card.stop,
          tp: card.target,
          reason: `${data!.live.headline} Guidance is education, not a signal to copy blindly.`,
          notes: `Guided call ${data!.live.asof} (${data!.live.confidence}) — ${card.size.note}`,
          auctionState:
            card.auctionState === "imbalance" ? "acceptance" : card.auctionState === "failed" ? "rejection" : card.auctionState ? "balance" : undefined,
          tags: ["guided"],
          ...(brokerTicket ? { brokerTicket } : {}),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { ticket?: number; verified?: boolean; error?: string };
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      setShowTicketForm(false);
      setTicketInput("");
      setLogMsg(`Logged to journal${body.ticket ? ` — ticket #${body.ticket}` : ""}${body.verified ? " · ✓ verified against broker ticket" : ""}. View it in the Trade Log.`);
    } catch (e) {
      setLogMsg(e instanceof Error ? e.message : "Could not log trade");
    } finally {
      setLoggingTrade(false);
    }
  };

  const toggleSpeak = () => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    if (speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    const t = data?.live;
    if (!t) return;
    const parts = [t.headline, t.plainSummary];
    if (t.card) {
      parts.push(
        `Trigger ${t.card.trigger}, stop ${t.card.stop}, target ${t.card.target}. Risk $${t.card.size.riskUsd.toFixed(2)}. Wrong if: ${t.card.invalidation}`,
      );
    } else {
      parts.push("Today's guidance is to stand aside.");
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(parts.join(". "));
    utter.onend = () => setSpeaking(false);
    utter.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(utter);
  };

  if (loading) {
    return (
      <div className="p-6 max-w-5xl">
        <div className="flex items-center justify-center gap-2 border border-border bg-card py-12">
          <Loader2 size={16} className="animate-spin text-muted-foreground" />
          <span className="text-sm text-muted-foreground">Building today's guided brief…</span>
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="p-6 max-w-5xl">
        <div className="border border-destructive/40 bg-destructive/5 p-4 text-center">
          <p className="text-sm text-foreground mb-2">Couldn't load the guided brief — try refreshing.</p>
          <button onClick={load} className="text-xs border border-border px-3 py-1.5 text-muted-foreground hover:text-foreground">Retry</button>
        </div>
      </div>
    );
  }

  const thesis = data.live;
  const isTrade = thesis.decision === "guided_trade" && thesis.card;
  const checkedCount = thesis.sundayChecklist.filter((i) => checked[i.key]).length;

  return (
    <div className="p-6 max-w-5xl">
      <div className="mb-6">
        <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">Quant Macro · Guided mode</p>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">Today&apos;s guided brief</h1>
          <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-border text-muted-foreground">
            {thesis.source} data · {thesis.asof}
          </span>
        </div>
        <p className="text-sm text-muted-foreground mt-1">
          The system does the macro homework and explains it in plain English. You decide the final trade — guidance is education, not a signal to copy blindly.
        </p>
      </div>

      <PipelineHealthStrip />

      {data.snapshotInfo?.stale && (
        <div className="border border-red-500/50 bg-red-500/5 p-3 mb-4 text-xs text-foreground">
          ⚠️ Macro data is stale — snapshot from {data.snapshotInfo.at ?? "unknown"} ({data.snapshotInfo.source} source
          {data.snapshotInfo.ageHours != null ? `, ${data.snapshotInfo.ageHours}h old` : ""}). The daily refresh may have failed;
          treat today&apos;s levels with caution. A health alert fires automatically when this happens.
        </div>
      )}

      {data.cotStale?.stale && (
        <div className="border border-amber-500/50 bg-amber-500/5 p-3 mb-4 text-xs text-foreground">
          COT positioning data is {data.cotStale.ageDays} days old (as of {data.cotStale.asof ?? "unknown"}) — the automatic
          fetch failed this cycle. You can upload the latest CSV on the{" "}
          <a className="underline" href="?project=quantmacro&section=cot">COT Positioning page</a> as an override.
        </div>
      )}

      {data.todaysEvents && data.todaysEvents.length > 0 && (
        <div className="border border-border bg-card p-4 mb-4">
          <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-2">Today&apos;s releases (UTC)</p>
          <ul className="space-y-1.5">
            {data.todaysEvents.map((e, i) => (
              <li key={i} className="flex items-baseline gap-2 text-sm">
                <span className="font-tabular text-muted-foreground w-12 shrink-0">{e.time || "—"}</span>
                <span className={"font-semibold " + (e.importance === "high" ? "text-red-500" : "text-amber-500")}>{e.currency}</span>
                <span className="text-foreground">{e.event}</span>
                {e.forecast && <span className="text-xs text-muted-foreground">fcast {e.forecast}{e.previous ? ` · prev ${e.previous}` : ""}</span>}
                {e.actual && <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">printed {e.actual}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {data.changes && data.changes.length > 0 && (
        <div className="border border-border bg-card p-4 mb-4">
          <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-2">
            What changed{data.previousAt ? ` since ${new Date(data.previousAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}` : ""}
          </p>
          <ul className="space-y-1.5">
            {data.changes.map((c, i) => (
              <li key={i} className="flex items-baseline gap-2 text-sm">
                <span className="text-foreground font-medium">{c.label}</span>
                <span className="font-tabular text-muted-foreground line-through decoration-red-500/50">{c.from}</span>
                <span aria-hidden>→</span>
                <span className="font-tabular text-foreground font-semibold">{c.to}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Decision hero */}
      <div className={cn("border p-5 mb-4", isTrade ? "border-emerald-500/50 bg-emerald-500/5" : "border-amber-500/50 bg-amber-500/5")}>
        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
          <h2 className="font-serif text-xl text-foreground">{thesis.headline}</h2>
          <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-border text-muted-foreground">
            Confidence: {thesis.confidence}
          </span>
        </div>
        <p className="text-sm text-foreground leading-relaxed mb-2">{thesis.plainSummary}</p>
        <p className="text-[11px] text-muted-foreground">
          {thesis.confidenceReasons.join(" · ")}
          {thesis.candidatePair ? ` · Leading candidate: ${thesis.candidatePair}` : ""}
        </p>
        <div className="flex flex-wrap items-center gap-3 mt-3">
          <button
            onClick={refreshMacro}
            disabled={refreshing}
            className="text-xs border border-border px-3 py-1.5 text-muted-foreground hover:text-foreground disabled:opacity-40 flex items-center gap-1.5"
            title="Re-run the macro pipeline now (takes ~30–90 seconds)"
          >
            {refreshing ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
            {refreshing ? "Refreshing macro data…" : "Refresh macro data"}
          </button>
          <button
            onClick={saveToday}
            disabled={saving || (!!data.savedToday && !data.savedToday.cronCreated)}
            className="text-xs border border-foreground bg-foreground text-background px-3 py-1.5 disabled:opacity-40"
          >
            {saving ? "Saving…" : data.savedToday?.cronCreated ? "Replace morning call with mine" : data.savedToday ? "Saved for today ✓" : "Save today's call"}
          </button>
          <button
            onClick={toggleSpeak}
            className="text-xs border border-border px-3 py-1.5 text-muted-foreground hover:text-foreground flex items-center gap-1.5"
          >
            {speaking ? <Square size={12} /> : <Volume2 size={12} />} {speaking ? "Stop listening" : "Listen to brief"}
          </button>
          {isTrade && thesis.card && (
            <button
              onClick={() => setShowTicketForm((v) => !v)}
              disabled={loggingTrade}
              className="text-xs border border-emerald-600/60 text-emerald-700 dark:text-emerald-400 px-3 py-1.5 disabled:opacity-40"
            >
              {loggingTrade ? "Logging…" : "Log guided trade to journal"}
            </button>
          )}
          <span className="text-[11px] text-muted-foreground">
            Sizing: ${data.riskSettings.riskUsd.toFixed(2)} risk ({data.riskSettings.riskPct}% of ${data.riskSettings.equity.toLocaleString()}, source: {data.riskSettings.source})
          </span>
          {saveMsg && <span className="text-[11px] text-muted-foreground">{saveMsg}</span>}
          {refreshMsg && <span className="text-[11px] text-muted-foreground">{refreshMsg}</span>}
          {logMsg && (
            <span className="text-[11px] text-muted-foreground">
              {logMsg}{" "}
              <a className="underline hover:text-foreground" href="?project=edgelog&section=trade-log">Open Trade Log</a>
            </span>
          )}
        </div>
        {isTrade && thesis.card && showTicketForm && (
          <div className="flex flex-wrap items-center gap-2 mt-3">
            <input
              value={ticketInput}
              onChange={(e) => setTicketInput(e.target.value.replace(/[^0-9]/g, ""))}
              placeholder="Broker ticket # (optional — verifies the trade)"
              inputMode="numeric"
              className="text-xs border border-border bg-transparent px-2 py-1.5 w-64 font-tabular"
            />
            <button
              onClick={logGuidedTrade}
              disabled={loggingTrade}
              className="text-xs border border-emerald-600/60 text-emerald-700 dark:text-emerald-400 px-3 py-1.5 disabled:opacity-40"
            >
              {loggingTrade ? "Logging…" : "Confirm log"}
            </button>
            <button
              onClick={() => { setShowTicketForm(false); setTicketInput(""); }}
              className="text-xs border border-border px-3 py-1.5 text-muted-foreground hover:text-foreground"
            >
              Cancel
            </button>
            <span className="text-[11px] text-muted-foreground">With a ticket it counts against the playbook; blank logs unverified (Telegram `verify` works too).</span>
          </div>
        )}
      </div>

      {/* Guided card */}
      {isTrade && thesis.card && (
        <div className="border border-border bg-card p-4 mb-4">
          <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-2">Trade card — only at the level</p>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
            <div><p className="text-[10px] uppercase text-muted-foreground">Pair</p><p className="font-tabular font-semibold text-foreground">{thesis.card.direction} {thesis.card.pair}</p></div>
            <div><p className="text-[10px] uppercase text-muted-foreground">Trigger (reference)</p><p className="font-tabular text-foreground">{thesis.card.trigger}</p></div>
            <div><p className="text-[10px] uppercase text-muted-foreground">Stop</p><p className="font-tabular text-negative">{thesis.card.stop}</p></div>
            <div><p className="text-[10px] uppercase text-muted-foreground">Target ({thesis.card.riskReward}R)</p><p className="font-tabular text-positive">{thesis.card.target}</p></div>
          </div>
          <p className="text-xs text-foreground mt-3">{thesis.card.size.note}</p>
          {thesis.card.size.lots != null && <p className="text-xs text-muted-foreground">Size: {thesis.card.size.lots} lots ({thesis.card.size.units?.toLocaleString()} units)</p>}
          <p className="text-xs text-muted-foreground mt-1"><span className="text-foreground font-medium">Wrong if:</span> {thesis.card.invalidation}</p>
          {thesis.card.expires && <p className="text-[11px] text-muted-foreground">Ticket expires {thesis.card.expires}.</p>}
          {watch.price != null && (
            <p className={"text-xs mt-2 font-medium " + (watch.accepted ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground")}>
              {watch.accepted
                ? `✅ Auction accepted ${thesis.card.direction === "Long" ? "above" : "below"} trigger — price held beyond ${thesis.card.trigger} for 60s+ (last ${watch.price})`
                : watch.since != null
                  ? `👀 Beyond trigger ${thesis.card.trigger} — confirming acceptance… (last ${watch.price})`
                  : `👀 Watching trigger ${thesis.card.trigger} — last ${watch.price}, not yet beyond`}
            </p>
          )}
        </div>
      )}

      {/* Gates */}
      <div className="border border-border bg-card p-4 mb-4">
        <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-3">Safety gates — all must pass</p>
        <div className="grid md:grid-cols-2 gap-2">
          {thesis.gates.map((g) => (
            <div key={g.key} className="flex items-start gap-2 text-xs">
              {g.passed
                ? <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                : <XCircle size={14} className="mt-0.5 shrink-0 text-red-500" />}
              <div>
                <span className={cn("font-medium", g.passed ? "text-foreground" : "text-red-600 dark:text-red-400")}>{g.label}</span>
                <span className="text-muted-foreground"> — {g.detail}</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Scorecard */}
      <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-2">The evidence chain — seven links</p>
      <div className="grid md:grid-cols-2 gap-3 mb-4">
        {thesis.links.map((l) => (
          <div key={l.key} className="border border-border bg-card p-3">
            <div className="flex items-center justify-between gap-2 mb-1">
              <p className="text-xs font-medium text-foreground">{l.label}</p>
              <span className={cn("text-[10px] uppercase tracking-wider px-1.5 py-0.5 border shrink-0", verdictCls[l.verdict])}>{l.verdict}</span>
            </div>
            <p className="text-xs text-muted-foreground mb-2">{l.evidence}</p>
            <details>
              <summary className="text-[11px] text-muted-foreground cursor-pointer flex items-center gap-1 hover:text-foreground">
                <HelpCircle size={12} /> Teach me — what this means
              </summary>
              <p className="text-[11px] text-foreground leading-relaxed mt-1.5">{l.plain}</p>
              <p className="text-[11px] text-muted-foreground leading-relaxed mt-1"><span className="text-foreground">What would change this:</span> {l.whatWouldChange}</p>
            </details>
            {LEARN_MODULE_BY_LINK[l.key] != null && (
              <a
                className="inline-block text-[11px] text-[var(--stem)] underline hover:opacity-80 mt-1.5"
                href={`?project=quantmacro&section=study-guide&module=${LEARN_MODULE_BY_LINK[l.key]}`}
              >
                Learn this in the Study Guide →
              </a>
            )}
          </div>
        ))}
      </div>

      {/* Sunday wizard */}
      <div className="border border-border bg-card p-4 mb-4">
        <div className="flex items-baseline justify-between mb-3">
          <p className="text-[10px] uppercase tracking-widest text-muted-foreground">Sunday prep — five questions before the week ({checkedCount}/5 done)</p>
          <a className="text-[11px] text-muted-foreground underline hover:text-foreground" href="?project=quantmacro&section=study-guide">Open Macro Study Guide</a>
        </div>
        <div className="flex flex-col gap-2">
          {thesis.sundayChecklist.map((item) => (
            <label key={item.key} className="flex items-start gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                className="mt-0.5 accent-emerald-600"
                checked={!!checked[item.key]}
                onChange={() => toggleCheck(item.key)}
              />
              <span>
                <span className="font-medium text-foreground">{item.question}:</span>{" "}
                <span className="text-muted-foreground">{item.answer}</span>
                <span className="block text-[11px] text-muted-foreground/80 mt-0.5">{item.detail}</span>
              </span>
            </label>
          ))}
        </div>
      </div>

      {/* Track record */}
      <div className="border border-border bg-card p-4 mb-4">
        <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-2">Guidance track record — scored against real prices</p>
        {data.stats.calls === 0 ? (
          <p className="text-xs text-muted-foreground">No saved calls yet. Save today's call above; outcomes are scored after 5–20 trading days.</p>
        ) : (
          <>
            <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs mb-3">
              <span className="text-muted-foreground">Calls <span className="text-foreground font-tabular font-medium">{data.stats.calls}</span></span>
              <span className="text-muted-foreground">Trade calls <span className="text-foreground font-tabular font-medium">{data.stats.tradeCalls}</span></span>
              <span className="text-muted-foreground">Resolved <span className="text-foreground font-tabular font-medium">{data.stats.resolved}</span></span>
              <span className="text-muted-foreground">Hit rate <span className="text-foreground font-tabular font-medium">{data.stats.hitRatePct != null ? `${data.stats.hitRatePct}%` : "—"}</span></span>
              <span className="text-muted-foreground">Avg R <span className="text-foreground font-tabular font-medium">{data.stats.avgR != null ? `${data.stats.avgR > 0 ? "+" : ""}${data.stats.avgR}` : "—"}</span></span>
              <span className="text-muted-foreground">Stand-aside days <span className="text-foreground font-tabular font-medium">{data.stats.standAside}</span></span>
              {data.stats.shadowEquity != null && (
                <span className="text-muted-foreground">Shadow equity <span className="text-foreground font-tabular font-medium">${data.stats.shadowEquity.toLocaleString()}</span> <span className="text-muted-foreground/70">(paper, from ${data.riskSettings.equity.toLocaleString()})</span></span>
              )}
            </div>
            <div className="flex flex-col gap-1">
              {data.history.slice(0, 10).map((h) => (
                <div key={h.id} className="flex flex-wrap items-baseline gap-x-3 text-[11px] border-b border-border/60 pb-1">
                  <span className="font-tabular text-muted-foreground">{h.dateKey}</span>
                  <span className={cn("font-medium", h.decision === "guided_trade" ? "text-emerald-700 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400")}>
                    {h.decision === "guided_trade" ? `${h.direction} ${h.pair}` : "Stand aside"}
                  </span>
                  <span className="text-muted-foreground">{h.confidence}</span>
                  <span className="ml-auto font-tabular text-muted-foreground">
                    {h.outcome.status}
                    {h.outcome.rMultiple != null ? ` · ${h.outcome.rMultiple > 0 ? "+" : ""}${h.outcome.rMultiple}R` : ""}
                    {h.outcome.daysObserved > 0 ? ` · ${h.outcome.daysObserved}d` : ""}
                  </span>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      {/* Glossary */}
      <div className="border border-border bg-card p-4">
        <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-2">Plain-English glossary</p>
        <div className="flex flex-col gap-2">
          {GLOSSARY.map((g) => (
            <details key={g.term}>
              <summary className="text-xs text-foreground cursor-pointer hover:underline">{g.term}</summary>
              <p className="text-[11px] text-muted-foreground leading-relaxed mt-1 pl-3 border-l border-border">{g.text}</p>
            </details>
          ))}
        </div>
      </div>
    </div>
  );
}

export default GuidedBriefPage;
