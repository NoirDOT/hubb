"use client";

import { useState } from "react";
import { Plus, TrendingUp, TrendingDown, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { saveTrade, fmtMoney, fmtR, type Trade, type Playbook } from "./shared";

const SESSIONS = ["London", "New York", "Asia", "Sydney"];

export function LogView({
  trades,
  playbooks,
  onAdded,
}: {
  trades: Trade[];
  playbooks: Playbook[];
  onAdded: () => void;
}) {
  const [adding, setAdding] = useState(false);

  return (
    <div className="fade-up px-4 pt-6 pb-4">
      <header className="mb-4 flex items-center justify-between">
        <div>
          <p className="text-[11px] uppercase tracking-[0.2em] text-[var(--primary)]">Trade Log</p>
          <h1 className="mt-0.5 text-2xl font-semibold tracking-tight">Objective facts</h1>
        </div>
        <button
          onClick={() => setAdding((s) => !s)}
          className="flex items-center gap-1.5 rounded-xl bg-[var(--primary)] px-3 py-2 text-sm font-semibold text-[var(--primary-foreground)]"
        >
          {adding ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
          {adding ? "Close" : "Add"}
        </button>
      </header>

      {adding && <QuickAdd playbooks={playbooks} onSaved={() => { setAdding(false); onAdded(); }} />}

      <div className="space-y-2">
        {trades.length === 0 && !adding && (
          <div className="rounded-2xl border border-dashed border-[var(--border)] p-8 text-center text-sm text-[var(--muted-foreground)]">
            No trades logged yet. Add your first — R, pips and % are computed for you.
          </div>
        )}
        {trades.map((t) => (
          <TradeRow key={t.id} trade={t} />
        ))}
      </div>
    </div>
  );
}

function TradeRow({ trade }: { trade: Trade }) {
  const win = (trade.netProfit ?? 0) > 0;
  const closed = trade.status === "closed";
  const dir = trade.direction === "buy" ? "long" : "short";
  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span
            className={cn(
              "flex h-7 w-7 items-center justify-center rounded-lg",
              trade.direction === "buy" ? "bg-[var(--primary)]/15" : "bg-destructive/15"
            )}
          >
            {trade.direction === "buy" ? (
              <TrendingUp className="h-3.5 w-3.5 text-[var(--primary)]" />
            ) : (
              <TrendingDown className="h-3.5 w-3.5 text-destructive" />
            )}
          </span>
          <div>
            <p className="text-sm font-semibold leading-none">{trade.symbol}</p>
            <p className="mt-0.5 text-[10px] text-[var(--muted-foreground)]">
              {dir} · {trade.lots} lots · {trade.session ?? "—"}
            </p>
          </div>
        </div>
        <div className="text-right">
          {closed ? (
            <>
              <p className={cn("text-sm font-semibold tabular-nums", win ? "text-[var(--primary)]" : "text-destructive")}>
                {fmtMoney(trade.netProfit)}
              </p>
              <p className={cn("text-[10px] tabular-nums", win ? "text-[var(--primary)]/80" : "text-destructive/80")}>
                {fmtR(trade.rMultiple)}
                {trade.pips != null && ` · ${trade.pips > 0 ? "+" : ""}${trade.pips}p`}
              </p>
            </>
          ) : (
            <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-400">
              OPEN
            </span>
          )}
        </div>
      </div>
      {trade.deviations && (
        <p className="mt-2 rounded-lg bg-amber-500/10 p-2 text-[11px] text-amber-400/90">
          Deviation: {trade.deviations}
        </p>
      )}
      {trade.fixForNext && (
        <p className="mt-1 rounded-lg bg-[var(--muted)]/40 p-2 text-[11px] text-[var(--muted-foreground)]">
          Fix next: {trade.fixForNext}
        </p>
      )}
    </div>
  );
}

function QuickAdd({ playbooks, onSaved }: { playbooks: Playbook[]; onSaved: () => void }) {
  const [symbol, setSymbol] = useState("");
  const [direction, setDirection] = useState<"buy" | "sell">("buy");
  const [session, setSession] = useState("London");
  const [lots, setLots] = useState("0.5");
  const [entry, setEntry] = useState("");
  const [sl, setSl] = useState("");
  const [tp, setTp] = useState("");
  const [exit, setExit] = useState("");
  const [commission, setCommission] = useState("0");
  const [playbookId, setPlaybookId] = useState("none");
  const [executedAsWritten, setExecutedAsWritten] = useState(true);
  const [deviations, setDeviations] = useState("");
  const [fixForNext, setFixForNext] = useState("");
  const [saving, setSaving] = useState(false);

  const canSave = symbol.trim() && entry && lots;

  async function submit() {
    if (!canSave) return;
    setSaving(true);
    try {
      await saveTrade({
        symbol: symbol.toUpperCase(),
        direction,
        session,
        lots: Number(lots),
        entry: Number(entry),
        sl: sl || null,
        tp: tp || null,
        exit: exit || null,
        commission: Number(commission) || 0,
        playbookId: playbookId === "none" ? null : playbookId,
        executedAsWritten,
        deviations: deviations || null,
        fixForNext: fixForNext || null,
        openTime: new Date().toISOString(),
        closeTime: exit ? new Date().toISOString() : null,
      });
      onSaved();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mb-4 space-y-3 rounded-2xl border border-[var(--primary)]/30 bg-[var(--card)] p-4">
      <div className="grid grid-cols-2 gap-3">
        <Field label="Symbol">
          <Input value={symbol} onChange={(e) => setSymbol(e.target.value.toUpperCase())} placeholder="XAUUSD" className="bg-[var(--background)]" />
        </Field>
        <Field label="Direction">
          <div className="grid grid-cols-2 gap-2">
            <button onClick={() => setDirection("buy")} className={cn("rounded-lg border py-2 text-xs font-medium", direction === "buy" ? "border-[var(--primary)] bg-[var(--primary)]/10 text-[var(--primary)]" : "border-[var(--border)]")}>Buy</button>
            <button onClick={() => setDirection("sell")} className={cn("rounded-lg border py-2 text-xs font-medium", direction === "sell" ? "border-destructive bg-destructive/10 text-destructive" : "border-[var(--border)]")}>Sell</button>
          </div>
        </Field>
        <Field label="Session">
          <Select value={session} onValueChange={setSession}>
            <SelectTrigger className="bg-[var(--background)]"><SelectValue /></SelectTrigger>
            <SelectContent>{SESSIONS.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
          </Select>
        </Field>
        <Field label="Lots">
          <Input value={lots} onChange={(e) => setLots(e.target.value)} inputMode="decimal" className="bg-[var(--background)]" />
        </Field>
        <Field label="Entry">
          <Input value={entry} onChange={(e) => setEntry(e.target.value)} inputMode="decimal" className="bg-[var(--background)]" />
        </Field>
        <Field label="Stop loss">
          <Input value={sl} onChange={(e) => setSl(e.target.value)} inputMode="decimal" placeholder="optional" className="bg-[var(--background)]" />
        </Field>
        <Field label="Take profit">
          <Input value={tp} onChange={(e) => setTp(e.target.value)} inputMode="decimal" placeholder="optional" className="bg-[var(--background)]" />
        </Field>
        <Field label="Exit (close it)">
          <Input value={exit} onChange={(e) => setExit(e.target.value)} inputMode="decimal" placeholder="leave blank = open" className="bg-[var(--background)]" />
        </Field>
        <Field label="Commission">
          <Input value={commission} onChange={(e) => setCommission(e.target.value)} inputMode="decimal" className="bg-[var(--background)]" />
        </Field>
        <Field label="Playbook">
          <Select value={playbookId} onValueChange={setPlaybookId}>
            <SelectTrigger className="bg-[var(--background)]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">— none —</SelectItem>
              {playbooks.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </Field>
      </div>

      <div className="rounded-xl border border-[var(--border)] bg-[var(--muted)]/30 p-3">
        <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-[var(--muted-foreground)]">
          Employee Mode audit (process only)
        </p>
        <button
          onClick={() => setExecutedAsWritten((s) => !s)}
          className={cn(
            "flex w-full items-center justify-between rounded-lg border px-3 py-2 text-sm transition",
            executedAsWritten ? "border-[var(--primary)] bg-[var(--primary)]/10 text-[var(--primary)]" : "border-[var(--border)]"
          )}
        >
          <span>Executed 100% as written?</span>
          <span className="text-xs font-semibold">{executedAsWritten ? "Yes" : "No"}</span>
        </button>
        {!executedAsWritten && (
          <>
            <Field label="Deviations (what / why)" className="mt-2">
              <Textarea value={deviations} onChange={(e) => setDeviations(e.target.value)} rows={2} className="bg-[var(--background)] resize-none" />
            </Field>
            <Field label="Fix for next time (one sentence)" className="mt-2">
              <Input value={fixForNext} onChange={(e) => setFixForNext(e.target.value)} className="bg-[var(--background)]" />
            </Field>
          </>
        )}
      </div>

      <button
        onClick={submit}
        disabled={!canSave || saving}
        className="w-full rounded-xl bg-[var(--primary)] py-3 text-sm font-semibold text-[var(--primary-foreground)] disabled:opacity-40"
      >
        {saving ? "Saving…" : "Log trade (auto-computes R, pips, %)"}
      </button>
    </div>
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
