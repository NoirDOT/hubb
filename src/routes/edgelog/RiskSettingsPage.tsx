"use client";

// Account & Risk — where the trader sets the account size and the risk caps.
//
// The Telegram bot checks every new trade against these numbers. The size
// changes often, so the page saves to the database and the bot reads it on
// the next message. No redeploy and no environment edit.

import { useEffect, useState } from "react";
import { Wallet, Save, AlertCircle } from "lucide-react";
import { PageHeader } from "@/components/edgelog/period-selector";
import { useToast } from "@/hooks/use-toast";

interface FirmPreset {
  id: string;
  name: string;
  source: string;
  caps: { equity: number; perTradePct: number; maxOpenPct: number; maxDailyLossPct: number };
  rules: string[];
}

// Account rules taken from the attached account terminals. A preset only
// fills the form; the trader still checks the numbers and presses Save.
const FIRM_PRESETS: FirmPreset[] = [
  {
    id: "equity-edge-instant-2500",
    name: "Equity Edge Instant · $2,500",
    source: "Account_Rules_Terminal.png · verified 12 Dec 2026",
    caps: { equity: 2500, perTradePct: 0.5, maxOpenPct: 1, maxDailyLossPct: 3 },
    rules: [
      "Firm daily loss 3% = $75",
      "Firm max loss 5% trailing = $125 (resets to $2,500)",
      "Firm per-trade cap 1% = $25. Your rule 0.5% = $12.50",
      "Consistency gate 15% · profit split 90%",
      "Flat by Friday · no weekend holds",
      "No new trade in the ±8 minutes around high-impact news",
      "Min average trade duration 2 min",
      "Two losses in a day → stop for the day",
    ],
  },
  {
    id: "the5ers-20k-pro",
    name: "The5ers · $20K Pro",
    source: "strategy_terminal_bootcamp_final.html · verified 07 Dec 2026",
    caps: { equity: 20000, perTradePct: 0.5, maxOpenPct: 1.5, maxDailyLossPct: 3 },
    rules: [
      "Pro stage 5% target = $1,000 · 4% max loss = $800",
      "Daily pause 3% = $600",
      "Your rule 0.5% = $100 per trade",
      "One budget per group: EURUSD/GBPUSD/GBPCAD · NZDCHF/AUDCHF · JP225",
      "Two losses → stop · halve risk in drawdown",
      "News allowed except bracketing · overnight and weekend holds allowed",
      "Leverage 1:30 · 30 days no activity closes the account",
    ],
  },
];

interface RiskLimits {
  equity: number;
  perTradePct: number;
  maxOpenPct: number;
  maxDailyLossPct: number;
  perTradeAmount: number;
  maxOpenAmount: number;
  maxDailyLossAmount: number;
  source: "database" | "env" | "default";
}

export function RiskSettingsPage() {
  const [equity, setEquity] = useState("");
  const [perTradePct, setPerTradePct] = useState("0.5");
  const [maxOpenPct, setMaxOpenPct] = useState("1.5");
  const [maxDailyLossPct, setMaxDailyLossPct] = useState("1.5");
  const [saved, setSaved] = useState<RiskLimits | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const { toast } = useToast();

  useEffect(() => {
    (async () => {
      try {
        const r = await fetch("/api/edgelog/risk-settings");
        const d: RiskLimits = await r.json();
        setSaved(d);
        setEquity(String(d.equity));
        setPerTradePct(String(d.perTradePct));
        setMaxOpenPct(String(d.maxOpenPct));
        setMaxDailyLossPct(String(d.maxDailyLossPct ?? 1.5));
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const num = (v: string) => {
    const n = Number(v);
    return isFinite(n) && n > 0 ? n : 0;
  };
  const perTradeAmount = num(equity) * (num(perTradePct) / 100);
  const maxOpenAmount = num(equity) * (num(maxOpenPct) / 100);
  const maxDailyLossAmount = num(equity) * (num(maxDailyLossPct) / 100);

  const applyPreset = (p: FirmPreset) => {
    setEquity(String(p.caps.equity));
    setPerTradePct(String(p.caps.perTradePct));
    setMaxOpenPct(String(p.caps.maxOpenPct));
    setMaxDailyLossPct(String(p.caps.maxDailyLossPct));
    toast({
      title: `${p.name} loaded`,
      description: "Check the caps and press Save to put them in force.",
      duration: 3000,
    });
  };

  const save = async () => {
    setSaving(true);
    try {
      const r = await fetch("/api/edgelog/risk-settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          equity: num(equity),
          perTradePct: num(perTradePct),
          maxOpenPct: num(maxOpenPct),
          maxDailyLossPct: num(maxDailyLossPct),
        }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
      setSaved(d);
      setEquity(String(d.equity));
      setPerTradePct(String(d.perTradePct));
      setMaxOpenPct(String(d.maxOpenPct));
      setMaxDailyLossPct(String(d.maxDailyLossPct ?? 1.5));
      toast({
        title: "Saved",
        description: `The bot now uses $${d.equity} with a $${d.perTradeAmount} cap per trade.`,
        duration: 3000,
      });
    } catch (e) {
      toast({
        title: "Not saved",
        description: e instanceof Error ? e.message : "Try again.",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Account &amp; Risk"
        subtitle="The account size and the caps the Telegram bot checks before it saves a trade."
        icon={<Wallet className="w-5 h-5" />}
      />

      <div className="edgelog-card p-5 mb-4">
        <div className="label-mono mb-1">Firm presets</div>
        <p className="text-[11px] font-serif text-[var(--text-3)] mb-3">
          From your attached account rules. Press Apply to fill the caps, check the numbers, then press Save.
          Rules without a box below stay with you; the bot only enforces the four caps.
        </p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {FIRM_PRESETS.map((p) => (
            <div key={p.id} className="border border-[var(--rule)] bg-[var(--bg-3)] p-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[13px] font-serif font-semibold">{p.name}</div>
                  <div className="text-[10px] font-serif text-[var(--text-3)]">{p.source}</div>
                </div>
                <button
                  onClick={() => applyPreset(p)}
                  className="shrink-0 px-2.5 py-1 border border-[var(--rule)] text-[11px] font-semibold hover:bg-[var(--bg-2)]"
                >
                  Apply
                </button>
              </div>
              <ul className="mt-2 space-y-1 text-[11px] font-serif text-[var(--text-2)]">
                {p.rules.map((r) => (
                  <li key={r}>· {r}</li>
                ))}
              </ul>
              <div className="mt-2 text-[10px] font-serif text-[var(--text-3)]">
                Fills: ${p.caps.equity.toLocaleString()} · {p.caps.perTradePct}% per trade ($
                {(p.caps.equity * p.caps.perTradePct / 100).toFixed(2)}) · {p.caps.maxOpenPct}% open ( $
                {(p.caps.equity * p.caps.maxOpenPct / 100).toFixed(2)}) · {p.caps.maxDailyLossPct}% daily loss ($
                {(p.caps.equity * p.caps.maxDailyLossPct / 100).toFixed(2)})
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 edgelog-card p-5">
          {loading ? (
            <div className="skeleton h-40" />
          ) : (
            <div className="space-y-5">
              <div>
                <label className="label-mono block mb-2">Account size (USD)</label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={equity}
                  onChange={(e) => setEquity(e.target.value)}
                  className="w-full bg-[var(--bg-3)] border border-[var(--rule)] px-3 py-2 text-[15px] font-serif focus:outline-none focus:ring-1 focus:ring-[var(--green)]"
                />
                <p className="text-[11px] font-serif text-[var(--text-3)] mt-1">
                  Change it when the balance changes. The bot uses the new number on the next message.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label-mono block mb-2">Risk per trade (%)</label>
                  <input
                    type="number"
                    min="0.01"
                    step="0.05"
                    value={perTradePct}
                    onChange={(e) => setPerTradePct(e.target.value)}
                    className="w-full bg-[var(--bg-3)] border border-[var(--rule)] px-3 py-2 text-[15px] font-serif focus:outline-none focus:ring-1 focus:ring-[var(--green)]"
                  />
                  <p className="text-[11px] font-serif text-[var(--text-3)] mt-1">
                    Your rule is 0.5%.
                  </p>
                </div>
                <div>
                  <label className="label-mono block mb-2">Max open risk (%)</label>
                  <input
                    type="number"
                    min="0.01"
                    step="0.5"
                    value={maxOpenPct}
                    onChange={(e) => setMaxOpenPct(e.target.value)}
                    className="w-full bg-[var(--bg-3)] border border-[var(--rule)] px-3 py-2 text-[15px] font-serif focus:outline-none focus:ring-1 focus:ring-[var(--green)]"
                  />
                  <p className="text-[11px] font-serif text-[var(--text-3)] mt-1">
                    All open trades together.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label-mono block mb-2">Max daily loss (%)</label>
                  <input
                    type="number"
                    min="0.01"
                    step="0.5"
                    value={maxDailyLossPct}
                    onChange={(e) => setMaxDailyLossPct(e.target.value)}
                    className="w-full bg-[var(--bg-3)] border border-[var(--rule)] px-3 py-2 text-[15px] font-serif focus:outline-none focus:ring-1 focus:ring-[var(--green)]"
                  />
                  <p className="text-[11px] font-serif text-[var(--text-3)] mt-1">
                    Loss taken today. Past this, the bot holds new trades.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="bg-[var(--bg-3)] border border-[var(--rule)] p-3">
                  <div className="label-mono mb-1">Cap per trade</div>
                  <div className="text-[20px] font-serif font-bold">${perTradeAmount.toFixed(2)}</div>
                </div>
                <div className="bg-[var(--bg-3)] border border-[var(--rule)] p-3">
                  <div className="label-mono mb-1">Cap for open risk</div>
                  <div className="text-[20px] font-serif font-bold">${maxOpenAmount.toFixed(2)}</div>
                </div>
                <div className="bg-[var(--bg-3)] border border-[var(--rule)] p-3">
                  <div className="label-mono mb-1">Cap for daily loss</div>
                  <div className="text-[20px] font-serif font-bold">${maxDailyLossAmount.toFixed(2)}</div>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <button
                  onClick={save}
                  disabled={saving || num(equity) <= 0}
                  className="inline-flex items-center gap-2 px-4 py-2 bg-[var(--green)] text-[var(--paper)] text-[12px] font-semibold disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  {saving ? "Saving…" : "Save"}
                </button>
                {saved && (
                  <span className="text-[11px] font-serif text-[var(--text-3)]">
                    In force: ${saved.equity} · {saved.perTradePct}% · {saved.maxOpenPct}% · {saved.maxDailyLossPct ?? 1.5}%
                  </span>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="edgelog-card p-5">
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-[var(--text-3)] mt-0.5 shrink-0" />
            <div className="space-y-2 text-[11px] font-serif text-[var(--text-2)] leading-relaxed">
              <p>
                The bot refuses a trade that risks more than the cap, or that pushes the open
                risk over the second cap. It also refuses a trade with no stop loss.
              </p>
              <p>
                When today&apos;s closed trades lose as much as the daily loss cap, the bot
                holds new trades. Only <code>force</code> goes past it.
              </p>
              <p>
                To save such a trade on purpose, send the line with <code>force</code> in front.
              </p>
              <p>
                Where the number comes from now:{" "}
                <strong>{saved?.source === "database" ? "this page" : saved?.source === "env" ? "environment variable" : "built-in default"}</strong>.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default RiskSettingsPage;
