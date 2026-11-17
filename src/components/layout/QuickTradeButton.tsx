"use client";

// ─────────────────────────────────────────────────────────────────────────────
// QuickTradeButton — floating action button (bottom-right, above the footer)
// for the Hub workspace.
//
//   • A 48px round emerald button with a Zap icon, fixed bottom-right above
//     the AppShell footer (h-9 = 36px footer → bottom-12 leaves a gap).
//   • Clicking opens a Dialog (shadcn/ui) with a compact paper-trade form:
//       pair, direction (LONG/SHORT), entry price, stop, target, thesis.
//   • On submit → POST /api/paper/start → toast "Paper trade started".
//   • Uses the pepy design tokens (var(--paper), var(--rule), var(--stem),
//     pepy-label, pepy-value, pepy-tag, pepy-btn-primary).
//   • Only rendered when `visible` is true (Hub workspace).
// ─────────────────────────────────────────────────────────────────────────────

import { useState } from "react";
import { Zap, Loader2, X } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogClose,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";

interface QuickTradeButtonProps {
  /** Whether to render the floating button. Caller (HubPage) sets this true. */
  visible: boolean;
}

type Direction = "LONG" | "SHORT";

interface FormState {
  pair: string;
  direction: Direction;
  entryPrice: string;
  stop: string;
  target: string;
  thesis: string;
}

const EMPTY_FORM: FormState = {
  pair: "",
  direction: "LONG",
  entryPrice: "",
  stop: "",
  target: "",
  thesis: "",
};

export function QuickTradeButton({ visible }: QuickTradeButtonProps) {
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const { toast } = useToast();

  if (!visible) return null;

  function setField<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.pair.trim()) {
      toast({
        title: "Pair required",
        description: "Enter a symbol (e.g. EUR/USD) before submitting.",
        variant: "destructive",
      });
      return;
    }
    setSubmitting(true);
    try {
      const entryPrice = form.entryPrice.trim()
        ? Number(form.entryPrice)
        : undefined;
      const stop = form.stop.trim() ? Number(form.stop) : undefined;
      const target = form.target.trim() ? Number(form.target) : undefined;
      const res = await fetch("/api/paper/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          strategy_id: `quick_${form.pair
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "_")}_${form.direction.toLowerCase()}`,
          symbol: form.pair.trim(),
          capital: 10_000,
          params: {
            thesis: form.thesis.trim(),
            source: "hub-quick-trade",
          },
          direction: form.direction,
          entry_price: entryPrice,
          stop_price: stop,
          target_price: target,
          is_paper: true,
        }),
      });
      if (!res.ok) {
        let msg = `HTTP ${res.status}`;
        try {
          const j = (await res.json()) as { error?: string; detail?: string };
          msg = j?.error ?? j?.detail ?? msg;
        } catch {
          /* ignore */
        }
        toast({
          title: "Paper trade failed",
          description: msg,
          variant: "destructive",
        });
        return;
      }
      const data = (await res.json().catch(() => ({}))) as {
        position_id?: string;
        message?: string;
      };
      toast({
        title: "Paper trade started",
        description: `${form.pair.toUpperCase()} ${form.direction}${
          data.position_id ? ` · ${data.position_id.slice(0, 12)}…` : ""
        }`,
      });
      setForm(EMPTY_FORM);
      setOpen(false);
    } catch (err: unknown) {
      toast({
        title: "Paper trade failed",
        description: err instanceof Error ? err.message : "Request failed",
        variant: "destructive",
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      {/* Floating action button */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Quick paper trade"
        title="Quick paper trade (new position)"
        className="fixed bottom-12 right-4 z-40 flex items-center justify-center w-12 h-12 rounded-full shadow-lg transition-transform hover:scale-105 active:scale-95"
        style={{
          background: "var(--stem)",
          color: "var(--paper)",
          border: "1px solid var(--stem-dark)",
        }}
      >
        <Zap size={20} />
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="sm:max-w-[480px] pepy-dialog"
          style={{
            background: "var(--paper)",
            border: "1px solid var(--rule)",
            borderRadius: "12px",
          }}
        >
          <DialogHeader>
            <div className="flex items-center gap-2">
              <span
                className="inline-flex items-center justify-center w-7 h-7 rounded-full"
                style={{ background: "var(--profit-bg)", color: "var(--stem)" }}
              >
                <Zap size={14} />
              </span>
              <DialogTitle className="pepy-heading-md" style={{ fontSize: "18px" }}>
                Quick paper trade
              </DialogTitle>
            </div>
            <DialogDescription className="pepy-label" style={{ marginTop: 4 }}>
              Open a paper position in one tap — no strategy config needed.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmit} className="space-y-4 mt-2">
            {/* Pair + direction */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="qt-pair" className="pepy-label">
                  Pair
                </Label>
                <Input
                  id="qt-pair"
                  value={form.pair}
                  onChange={(e) => setField("pair", e.target.value)}
                  placeholder="EUR/USD"
                  autoComplete="off"
                  className="pepy-value"
                  style={{ fontSize: "13px" }}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="qt-direction" className="pepy-label">
                  Direction
                </Label>
                <div className="flex gap-1.5 h-9">
                  {(["LONG", "SHORT"] as const).map((d) => {
                    const active = form.direction === d;
                    return (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setField("direction", d)}
                        className="flex-1 pepy-tag"
                        style={{
                          height: "100%",
                          justifyContent: "center",
                          cursor: "pointer",
                          borderColor: active
                            ? d === "LONG"
                              ? "var(--stem)"
                              : "var(--loss)"
                            : "var(--rule)",
                          background: active
                            ? d === "LONG"
                              ? "var(--profit-bg)"
                              : "var(--loss-bg)"
                            : "transparent",
                          color: active
                            ? d === "LONG"
                              ? "var(--stem)"
                              : "var(--loss)"
                            : "var(--ink)",
                          opacity: active ? 1 : 0.7,
                        }}
                        aria-pressed={active}
                      >
                        {d}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Entry / stop / target */}
            <div className="grid grid-cols-3 gap-3">
              {(
                [
                  { key: "entryPrice", label: "Entry", placeholder: "1.0850" },
                  { key: "stop", label: "Stop", placeholder: "1.0800" },
                  { key: "target", label: "Target", placeholder: "1.0950" },
                ] as const
              ).map((f) => (
                <div key={f.key} className="space-y-1.5">
                  <Label htmlFor={`qt-${f.key}`} className="pepy-label">
                    {f.label}
                  </Label>
                  <Input
                    id={`qt-${f.key}`}
                    inputMode="decimal"
                    value={form[f.key]}
                    onChange={(e) => setField(f.key, e.target.value)}
                    placeholder={f.placeholder}
                    autoComplete="off"
                    className="pepy-value"
                    style={{ fontSize: "13px" }}
                  />
                </div>
              ))}
            </div>

            {/* Thesis */}
            <div className="space-y-1.5">
              <Label htmlFor="qt-thesis" className="pepy-label">
                Thesis
              </Label>
              <Textarea
                id="qt-thesis"
                value={form.thesis}
                onChange={(e) => setField("thesis", e.target.value)}
                placeholder="Why is this trade worth taking? What's the setup / catalyst / R:R?"
                rows={3}
                className="pepy-body-serif"
                style={{ fontSize: "13px" }}
              />
            </div>

            <DialogFooter className="gap-2 sm:gap-2 pt-2">
              <DialogClose asChild>
                <Button
                  type="button"
                  variant="ghost"
                  className="pepy-btn-ghost"
                  style={{ height: "2.5rem" }}
                  disabled={submitting}
                >
                  <X size={14} />
                  Cancel
                </Button>
              </DialogClose>
              <Button
                type="submit"
                disabled={submitting}
                className="pepy-btn-primary"
                style={{ height: "2.5rem" }}
              >
                {submitting ? (
                  <>
                    <Loader2 size={14} className="animate-spin" />
                    Starting…
                  </>
                ) : (
                  <>
                    <Zap size={14} />
                    Start trade
                  </>
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

export default QuickTradeButton;
