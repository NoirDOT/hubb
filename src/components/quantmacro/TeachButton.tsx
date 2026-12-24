"use client";
import { useState } from "react";
import { Loader2, GraduationCap, X } from "lucide-react";

interface TeachButtonProps {
  topic: string;
  context?: string;
  label?: string;
}

export function TeachButton({ topic, context, label = "Teach" }: TeachButtonProps) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleTeach() {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    if (text) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/quant-macro/teach", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic, context }),
      });
      if (!res.ok) throw new Error("Failed");
      const data = await res.json();
      setText(data.text);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="inline-block">
      <button
        onClick={handleTeach}
        className="inline-flex items-center gap-1 text-[10px] uppercase tracking-wider text-muted-foreground hover:text-foreground border border-border px-2 py-0.5 transition-colors"
      >
        <GraduationCap size={12} />
        {label}
      </button>
      {open && (
        <div className="mt-2 border border-border bg-card p-3 max-w-md">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[10px] uppercase tracking-wider text-muted-foreground">Teach</span>
            <button onClick={() => setOpen(false)} className="text-muted-foreground hover:text-foreground">
              <X size={12} />
            </button>
          </div>
          {loading && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 size={14} className="animate-spin" />
              Thinking...
            </div>
          )}
          {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
          {text && <p className="text-sm text-foreground leading-relaxed">{text}</p>}
        </div>
      )}
    </div>
  );
}
