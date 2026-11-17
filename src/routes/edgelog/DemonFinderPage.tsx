"use client";

import { useEffect, useState, useCallback } from "react";
import { Skull, Plus, AlertTriangle } from "lucide-react";
import { PageHeader } from "@/components/edgelog/period-selector";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";

interface Demon {
  id: string; name: string; description: string | null;
  count: number; killSwitchThreshold: number; lastSeen: string | null;
}

export function DemonFinderPage() {
  const [demons, setDemons] = useState<Demon[]>([]);
  const [loading, setLoading] = useState(true);
  const [newName, setNewName] = useState("");
  const [newThreshold, setNewThreshold] = useState("3");
  const [busy, setBusy] = useState(false);
  const { toast } = useToast();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/edgelog/demons");
      const d = await res.json();
      setDemons(d.demons || []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function bump(name: string) {
    setBusy(true);
    try {
      const res = await fetch("/api/edgelog/demons", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, action: "bump" }),
      });
      const d = await res.json();
      if (d.demon && d.demon.count >= d.demon.killSwitchThreshold) {
        toast({ title: `"${name}" breached kill-switch — STOP TRADING`, variant: "destructive", duration: 3000 });
      }
      load();
    } finally {
      setBusy(false);
    }
  }

  async function reset(name: string) {
    setBusy(true);
    try {
      await fetch("/api/edgelog/demons", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, action: "reset" }),
      });
      toast({ title: `"${name}" reset to 0.`, duration: 2000 });
      load();
    } finally {
      setBusy(false);
    }
  }

  async function create() {
    if (!newName.trim()) return;
    setBusy(true);
    try {
      const res = await fetch("/api/edgelog/demons", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newName.trim(), killSwitchThreshold: Number(newThreshold), action: "create" }),
      });
      if (res.ok) {
        toast({ title: `Tracking "${newName.trim()}"`, duration: 2000 });
        setNewName("");
        setNewThreshold("3");
        load();
      }
    } finally {
      setBusy(false);
    }
  }

  const activeCount = demons.filter(d => d.count > 0).length;

  return (
    <div>
      <PageHeader
        title="Demon Finder"
        subtitle="Per-error tally with kill-switch."
        icon={<Skull size={20} />}
        right={
          <span style={{ fontFamily: "var(--font-geist-mono)", fontSize: 12, color: "var(--text-3)" }}>
            {activeCount} active
          </span>
        }
      />

      {/* Create form */}
      <div style={{
        background: "var(--paper)", border: "1px solid var(--rule)",
        padding: 16, marginBottom: 20,
      }}>
        <Label style={{ fontSize: 11, color: "var(--text-3)", marginBottom: 8, display: "block" }}>
          Track a new execution error
        </Label>
        <div style={{ display: "flex", gap: 12, alignItems: "flex-end" }}>
          <div style={{ flex: 2 }}>
            <LabelMini>Demon name</LabelMini>
            <Input
              value={newName}
              onChange={e => setNewName(e.target.value)}
              placeholder="e.g. Moved my stop loss"
              style={{ background: "var(--paper-2)", borderRadius: 0 }}
            />
          </div>
          <div style={{ flex: 1 }}>
            <LabelMini>Kill-switch at</LabelMini>
            <Select value={newThreshold} onValueChange={setNewThreshold}>
              <SelectTrigger style={{ background: "var(--paper-2)", borderRadius: 0 }}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => <SelectItem key={n} value={String(n)}>{n}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <Button
            onClick={create}
            disabled={busy || !newName.trim()}
            style={{ borderRadius: 0, background: "var(--green)", color: "var(--paper)", whiteSpace: "nowrap" }}
          >
            <Plus size={14} style={{ marginRight: 4 }} /> Track
          </Button>
        </div>
      </div>

      {/* Demon list */}
      {loading ? (
        <div style={{ textAlign: "center", padding: 32, color: "var(--text-3)" }}>Loading…</div>
      ) : demons.length === 0 ? (
        <div style={{ textAlign: "center", padding: 32, color: "var(--text-3)", fontSize: 13 }}>
          No demons tracked yet. Add your common execution errors above.
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {demons.map(d => {
            const breached = d.count >= d.killSwitchThreshold;
            return (
              <div key={d.id} style={{
                background: breached ? "var(--red-soft)" : "var(--paper)",
                border: `1px solid ${breached ? "var(--red)" : "var(--rule)"}`,
                borderLeft: breached ? "3px solid var(--red)" : "1px solid var(--rule)",
                padding: 14,
              }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                  <div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span style={{ fontSize: 14, fontWeight: 600, color: "var(--text-1)" }}>{d.name}</span>
                      {breached && (
                        <span style={{
                          display: "flex", alignItems: "center", gap: 4,
                          padding: "2px 8px", fontSize: 10, fontWeight: 700,
                          background: "var(--red)", color: "var(--paper)",
                        }}>
                          <AlertTriangle size={10} /> STOP TRADING
                        </span>
                      )}
                    </div>
                    <p style={{ fontSize: 11, color: "var(--text-3)", marginTop: 2 }}>
                      Kill-switch at {d.killSwitchThreshold}
                      {d.lastSeen && ` · last ${timeAgo(d.lastSeen)}`}
                    </p>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                    {/* threshold dots */}
                    <div style={{ display: "flex", gap: 4 }}>
                      {Array.from({ length: d.killSwitchThreshold }).map((_, i) => (
                        <div key={i} style={{
                          width: 8, height: 8, borderRadius: "50%",
                          background: i < d.count ? "var(--red)" : "var(--bg-3)",
                          border: `1px solid ${i < d.count ? "var(--red)" : "var(--rule)"}`,
                        }} />
                      ))}
                    </div>
                    <span style={{
                      fontFamily: "var(--font-geist-mono)", fontSize: 18, fontWeight: 700,
                      color: breached ? "var(--red)" : "var(--text-1)", minWidth: 24, textAlign: "right",
                    }}>
                      {d.count}
                    </span>
                    <Button
                      onClick={() => bump(d.name)}
                      disabled={busy}
                      size="sm"
                      variant="outline"
                      style={{ borderRadius: 0, borderColor: "var(--red)", color: "var(--red)" }}
                    >
                      Bump
                    </Button>
                    <Button
                      onClick={() => reset(d.name)}
                      disabled={busy}
                      size="sm"
                      variant="ghost"
                      style={{ borderRadius: 0, color: "var(--text-3)" }}
                    >
                      Reset
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function LabelMini({ children }: { children: React.ReactNode }) {
  return <Label style={{ display: "block", marginBottom: 4, fontSize: 11, color: "var(--text-3)" }}>{children}</Label>;
}

function timeAgo(iso: string): string {
  const s = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export default DemonFinderPage;
