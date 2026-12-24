"use client";
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

export function StatementDiffPage() {
  const [prev, setPrev] = useState("");
  const [next, setNext] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<{
    tone: number;
    hawkishAdded: string[];
    dovishAdded: string[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function compare() {
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch("/api/quant-macro/statement-diff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prev, next }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j?.error ?? `HTTP ${res.status}`);
      }
      const data = await res.json();
      setResult(data);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="p-6 max-w-5xl">
      <div className="mb-6">
        <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">Quant Macro</p>
        <h1 className="font-serif text-2xl md:text-3xl text-foreground">Statement Diff</h1>
        <p className="text-xs text-muted-foreground mt-1">
          Paste two central-bank statements. See which hawkish and dovish phrases were added.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
        <div>
          <label className="text-xs text-muted-foreground uppercase tracking-wider mb-1 block">Previous statement</label>
          <textarea
            value={prev}
            onChange={(e) => setPrev(e.target.value)}
            className="w-full h-48 border bg-card p-3 text-sm text-foreground resize-none"
            placeholder="Paste the previous statement here..."
          />
        </div>
        <div>
          <label className="text-xs text-muted-foreground uppercase tracking-wider mb-1 block">New statement</label>
          <textarea
            value={next}
            onChange={(e) => setNext(e.target.value)}
            className="w-full h-48 border bg-card p-3 text-sm text-foreground resize-none"
            placeholder="Paste the new statement here..."
          />
        </div>
      </div>

      <button
        onClick={() => void compare()}
        disabled={loading || !prev || !next}
        className="inline-flex items-center gap-2 border px-4 py-2 text-sm disabled:opacity-50 mb-4"
      >
        {loading && <Loader2 size={14} className="animate-spin" />}
        Compare
      </button>

      {error && (
        <div className="border border-destructive/40 bg-destructive/5 p-3 text-sm text-red-600 dark:text-red-400 mb-4">
          {error}
        </div>
      )}

      {result && (
        <div className="space-y-4">
          <div className="border bg-card p-4">
            <div className="text-xs text-muted-foreground uppercase tracking-wider mb-2">Tone score</div>
            <div className={cn("font-tabular text-2xl font-bold", result.tone > 0 ? "text-emerald-700 dark:text-emerald-400" : result.tone < 0 ? "text-red-600 dark:text-red-400" : "text-muted-foreground")}>
              {result.tone > 0 ? "+" : ""}{result.tone} ({result.tone > 0 ? "hawkish" : result.tone < 0 ? "dovish" : "neutral"})
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="border bg-card p-4">
              <div className="text-xs text-muted-foreground uppercase tracking-wider mb-2">Hawkish phrases added</div>
              {result.hawkishAdded.length === 0 ? (
                <p className="text-sm text-muted-foreground">None</p>
              ) : (
                <ul className="space-y-1">
                  {result.hawkishAdded.map((p) => (
                    <li key={p} className="text-sm text-emerald-700 dark:text-emerald-400">+ {p}</li>
                  ))}
                </ul>
              )}
            </div>
            <div className="border bg-card p-4">
              <div className="text-xs text-muted-foreground uppercase tracking-wider mb-2">Dovish phrases added</div>
              {result.dovishAdded.length === 0 ? (
                <p className="text-sm text-muted-foreground">None</p>
              ) : (
                <ul className="space-y-1">
                  {result.dovishAdded.map((p) => (
                    <li key={p} className="text-sm text-red-600 dark:text-red-400">+ {p}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default StatementDiffPage;
