"use client";

import { useEffect, useState, useCallback } from "react";
import { ShieldCheck, RefreshCw, Check } from "lucide-react";
import { PageHeader } from "@/components/edgelog/period-selector";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";

interface Box { stamped: boolean; stampedAt?: string; processEntryId?: string }
interface StampCard {
  id: string; name: string; boxes: Box[];
  stampedCount: number; totalCount: number;
  completedCards: number; goalCount: number;
}

export function StampCardPage() {
  const [card, setCard] = useState<StampCard | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const { toast } = useToast();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/edgelog/stamp-card");
      const d = await res.json();
      if (d.card) {
        const boxes: Box[] = typeof d.card.boxes === "string" ? JSON.parse(d.card.boxes) : d.card.boxes;
        setCard({
          ...d.card,
          boxes,
          stampedCount: boxes.filter(b => b.stamped).length,
          totalCount: boxes.length,
        });
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function stamp() {
    setBusy(true);
    try {
      const res = await fetch("/api/edgelog/stamp-card", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "stamp" }),
      });
      const d = await res.json();
      if (d.card) {
        const boxes: Box[] = typeof d.card.boxes === "string" ? JSON.parse(d.card.boxes) : d.card.boxes;
        setCard({ ...d.card, boxes, stampedCount: boxes.filter(b => b.stamped).length, totalCount: boxes.length });
        toast({ title: "Stamped — you followed the rules.", duration: 2000 });
      }
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    if (!confirm("Archive this card and start a new 20-box card?")) return;
    setBusy(true);
    try {
      const res = await fetch("/api/edgelog/stamp-card", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reset" }),
      });
      const d = await res.json();
      if (d.card) {
        const boxes: Box[] = typeof d.card.boxes === "string" ? JSON.parse(d.card.boxes) : d.card.boxes;
        setCard({ ...d.card, boxes, stampedCount: 0, totalCount: boxes.length });
        toast({ title: `Card archived — new card started.`, duration: 2000 });
      }
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return <div style={{ textAlign: "center", padding: 48, color: "var(--text-3)" }}>Loading…</div>;
  }

  const stampedCount = card?.stampedCount ?? 0;
  const full = stampedCount >= (card?.totalCount ?? 20);

  return (
    <div>
      <PageHeader
        title="Stamp Card"
        subtitle="Process adherence — no P/L, no win/loss."
        icon={<ShieldCheck size={20} />}
        right={
          <span style={{ fontFamily: "var(--font-geist-mono)", fontSize: 12, color: "var(--text-2)" }}>
            {stampedCount}/{card?.totalCount ?? 20} · Card #{(card?.completedCards ?? 0) + 1} · {card?.completedCards ?? 0} completed
          </span>
        }
      />

      {/* The rule */}
      <div style={{
        border: "1px solid var(--gold)", background: "var(--gold-soft)",
        padding: 14, marginBottom: 20,
      }}>
        <p style={{ fontSize: 13, color: "var(--text-1)", lineHeight: 1.5 }}>
          <strong>Stamp ONLY when you executed 100% per rules.</strong> Do not record P/L or win/loss on this card.
          The point is to detach from single-trade outcomes and let probability work.
        </p>
      </div>

      {/* The 20 boxes */}
      <div style={{
        display: "grid", gridTemplateColumns: "repeat(10, 1fr)", gap: 8,
        marginBottom: 20,
      }}>
        {card?.boxes.map((b, i) => (
          <div key={i} style={{
            aspectRatio: "1", border: `1px solid ${b.stamped ? "var(--green)" : "var(--rule)"}`,
            background: b.stamped ? "var(--green-soft)" : "var(--bg-3)",
            display: "flex", alignItems: "center", justifyContent: "center",
            position: "relative", borderRadius: 0,
          }}>
            {b.stamped ? (
              <ShieldCheck size={16} style={{ color: "var(--green)" }} />
            ) : (
              <span style={{ fontSize: 10, color: "var(--text-3)", fontFamily: "var(--font-geist-mono)" }}>{i + 1}</span>
            )}
          </div>
        ))}
      </div>

      {/* Progress bar */}
      <div style={{
        height: 4, background: "var(--bg-3)", marginBottom: 20, position: "relative", overflow: "hidden",
      }}>
        <div style={{
          width: `${(stampedCount / (card?.totalCount ?? 20)) * 100}%`,
          height: "100%", background: "var(--green)",
          transition: "width 0.3s ease",
        }} />
      </div>

      {/* Actions */}
      <div style={{ display: "flex", gap: 12 }}>
        <Button
          onClick={stamp}
          disabled={busy || full}
          style={{
            flex: 1, borderRadius: 0, background: "var(--green)", color: "var(--paper)",
            opacity: (busy || full) ? 0.4 : 1,
          }}
        >
          <Check size={16} style={{ marginRight: 6 }} />
          {full ? "Card complete — archive it" : "Stamp — I followed the rules"}
        </Button>
        <Button
          onClick={reset}
          disabled={busy}
          variant="outline"
          style={{ borderRadius: 0, borderColor: "var(--rule)" }}
        >
          <RefreshCw size={16} />
        </Button>
      </div>

      {/* Goal */}
      <p style={{ textAlign: "center", fontSize: 11, color: "var(--text-3)", marginTop: 16 }}>
        Goal: complete {card?.goalCount ?? 5} cards · {card?.completedCards ?? 0} done
      </p>
    </div>
  );
}

export default StampCardPage;
