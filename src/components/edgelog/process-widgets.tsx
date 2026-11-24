"use client";

import { useEffect, useState } from "react";
import { ShieldCheck, Flame, AlertTriangle, Ban } from "lucide-react";

// Process-journal widgets for the EdgeLog Dashboard — the Stamp Card progress,
// the Demon tally, and the Circuit Breaker status live here as live read-outs.
// Stamping + bumping happens from the Trade Log drawer's Employee-Mode audit.

interface Box { stamped: boolean }
interface StampCard {
  id: string; name: string; boxes: Box[] | string;
  completedCards: number; goalCount: number;
}
interface Demon {
  id: string; name: string; count: number;
  killSwitchThreshold: number; lastSeen: string | null;
}
interface CircuitBreaker {
  weeklyLosses: number; weeklyLimit: number; weeklyTripped: boolean;
  monthlyLosses: number; monthlyLimit: number; monthlyTripped: boolean;
  clearedToTrade: boolean;
}

export function ProcessWidgets() {
  const [card, setCard] = useState<StampCard | null>(null);
  const [demons, setDemons] = useState<Demon[]>([]);
  const [breaker, setBreaker] = useState<CircuitBreaker | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    Promise.all([
      fetch("/api/edgelog/stamp-card").then(r => r.json()).catch(() => null),
      fetch("/api/edgelog/demons").then(r => r.json()).catch(() => null),
      fetch("/api/edgelog/circuit-breaker").then(r => r.json()).catch(() => null),
    ]).then(([c, d, b]) => {
      if (!alive) return;
      if (c?.card) setCard(c.card);
      if (d?.demons) setDemons(d.demons);
      if (b?.weeklyLosses !== undefined) setBreaker(b);
      setLoading(false);
    });
    return () => { alive = false; };
  }, []);

  if (loading) return null;

  const boxes: Box[] = card
    ? (typeof card.boxes === "string" ? JSON.parse(card.boxes) : card.boxes)
    : [];
  const stamped = boxes.filter(b => b.stamped).length;
  const total = boxes.length || 20;
  const activeDemons = demons.filter(d => d.count > 0);
  const killSwitch = demons.some(d => d.count >= d.killSwitchThreshold);

  return (
    <div className="space-y-4 mb-4">
      {/* Circuit Breaker — full width */}
      {breaker && (
        <div className={`edgelog-card p-4 ${breaker.clearedToTrade ? "" : "border-l-2 border-l-[var(--red)]"}`}>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Ban className={`w-4 h-4 ${breaker.clearedToTrade ? "text-[var(--green)]" : "text-[var(--red)]"}`} />
              <span className="label-mono">Circuit Breaker</span>
            </div>
            <span className={`text-[10px] font-mono font-bold ${breaker.clearedToTrade ? "text-[var(--green)]" : "text-[var(--red)]"}`}>
              {breaker.clearedToTrade ? "✓ CLEARED TO TRADE" : "🛑 STOP TRADING"}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-3 mt-3">
            <div className={`p-2 text-center ${breaker.weeklyTripped ? "bg-[var(--red-soft)]" : "bg-[var(--bg-3)]"}`}>
              <div className="text-[10px] text-[var(--text-3)] uppercase">This Week</div>
              <div className={`text-[18px] font-bold font-mono ${breaker.weeklyTripped ? "text-[var(--red)]" : "text-[var(--text-1)]"}`}>
                {breaker.weeklyLosses}/{breaker.weeklyLimit}
              </div>
              <div className="text-[9px] text-[var(--text-3)]">losses → stop for week</div>
            </div>
            <div className={`p-2 text-center ${breaker.monthlyTripped ? "bg-[var(--red-soft)]" : "bg-[var(--bg-3)]"}`}>
              <div className="text-[10px] text-[var(--text-3)] uppercase">This Month</div>
              <div className={`text-[18px] font-bold font-mono ${breaker.monthlyTripped ? "text-[var(--red)]" : "text-[var(--text-1)]"}`}>
                {breaker.monthlyLosses}/{breaker.monthlyLimit}
              </div>
              <div className="text-[9px] text-[var(--text-3)]">losses → stop for month</div>
            </div>
          </div>
        </div>
      )}

      {/* Stamp Card + Demon tally — side by side */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Stamp Card widget */}
        <div className="edgelog-card p-4">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[var(--green)]" />
              <span className="label-mono">Stamp Card</span>
            </div>
            <span className="text-[10px] font-serif text-[var(--text-3)] font-mono">
              {stamped}/{total} · card {(card?.completedCards ?? 0) + 1}
            </span>
          </div>
          <p className="text-[10px] font-serif text-[var(--text-3)] mb-3">
            Stamp only when you executed 100% per rules. No P/L. No win/loss.
          </p>
          <div className="grid grid-cols-10 gap-1">
            {boxes.map((b, i) => (
              <div key={i} className="aspect-square flex items-center justify-center"
                style={{
                  border: `1px solid ${b.stamped ? "var(--green)" : "var(--rule)"}`,
                  background: b.stamped ? "var(--green-soft)" : "var(--bg-3)",
                }}>
                {b.stamped && <ShieldCheck className="w-3 h-3 text-[var(--green)]" />}
              </div>
            ))}
          </div>
          <div className="mt-3 h-1 bg-[var(--bg-3)]">
            <div className="h-full bg-[var(--green)] transition-all"
              style={{ width: `${(stamped / total) * 100}%` }} />
          </div>
        </div>

        {/* Demon tally widget */}
        <div className="edgelog-card p-4">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2">
              <Flame className="w-4 h-4 text-[var(--gold)]" />
              <span className="label-mono">Demon Tally</span>
            </div>
            <span className="text-[10px] font-serif text-[var(--text-3)] font-mono">
              {activeDemons.length} active
            </span>
          </div>
          {killSwitch && (
            <div className="mb-2 flex items-center gap-2 p-2"
              style={{ background: "var(--red-soft)", border: "1px solid var(--red)" }}>
              <AlertTriangle className="w-3 h-3 text-[var(--red)]" />
              <span className="text-[10px] font-bold text-[var(--red)]">STOP TRADING — kill-switch breached</span>
            </div>
          )}
          {activeDemons.length === 0 ? (
            <p className="text-[11px] font-serif text-[var(--text-3)] italic py-4 text-center">
              No demons triggered. Keep it clean.
            </p>
          ) : (
            <div className="flex flex-col gap-1.5 max-h-[120px] overflow-y-auto">
              {activeDemons.map(d => {
                const breached = d.count >= d.killSwitchThreshold;
                return (
                  <div key={d.id} className="flex items-center justify-between text-[11px] font-serif"
                    style={{
                      padding: "6px 8px",
                      background: breached ? "var(--red-soft)" : "var(--bg-3)",
                      border: `1px solid ${breached ? "var(--red)" : "var(--rule)"}`,
                    }}>
                    <span style={{ color: breached ? "var(--red)" : "var(--text-2)" }}>{d.name}</span>
                    <div className="flex items-center gap-2">
                      <div className="flex gap-1">
                        {Array.from({ length: d.killSwitchThreshold }).map((_, i) => (
                          <div key={i} className="w-1.5 h-1.5 rounded-full"
                            style={{ background: i < d.count ? "var(--red)" : "var(--bg-4)" }} />
                        ))}
                      </div>
                      <span className="font-mono font-bold" style={{ color: breached ? "var(--red)" : "var(--text-1)" }}>
                        {d.count}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

