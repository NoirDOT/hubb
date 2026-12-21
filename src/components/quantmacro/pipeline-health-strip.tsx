"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";

/**
 * PipelineHealthStrip — last successful run time per cron/pipeline
 * (from /api/quant-macro/pipeline-health), so a dead refresh cron is
 * visible at a glance instead of only via the 12:30 alert.
 */

interface CronRun {
  pipeline: string;
  label: string;
  status: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
}

interface HealthResponse {
  generatedAt: string;
  crons: CronRun[];
  snapshot: { at: string; source: string } | null;
  eventActuals?: Array<{
    kind: string;
    total: number | null;
    withActual: number | null;
    latestActualAt: string | null;
  }>;
}

function relativeAge(iso: string | null): string {
  if (!iso) return "never";
  const diff = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(diff) || diff < 0) return "just now";
  if (diff < 60_000) return "just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return `${Math.floor(diff / 86_400_000)}d ago`;
}

function dotCls(status: string | null): string {
  if (status === "success") return "bg-emerald-500";
  if (status === "failed") return "bg-red-500";
  if (status === "running" || status === "partial") return "bg-amber-500";
  return "bg-muted-foreground/40";
}

export function PipelineHealthStrip() {
  const [data, setData] = useState<HealthResponse | null>(null);
  const [nonce, setNonce] = useState(0);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/quant-macro/pipeline-health", { cache: "no-store" });
      if (res.ok) setData((await res.json()) as HealthResponse);
    } catch {
      // Strip is diagnostic only — stay silent on failure.
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, nonce]);

  if (!data) return null;

  return (
    <div className="border border-border px-3 py-2 mb-4 flex flex-wrap items-center gap-x-4 gap-y-1.5">
      <span className="text-[10px] uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
        Pipeline
        <button
          onClick={() => setNonce((n) => n + 1)}
          className="text-muted-foreground hover:text-foreground transition"
          title="Refresh pipeline status"
          aria-label="Refresh pipeline status"
        >
          <RefreshCw size={11} />
        </button>
      </span>
      {data.crons.map((c) => (
        <span
          key={c.pipeline}
          className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground"
          title={[
            c.label,
            c.startedAt ? `started ${new Date(c.startedAt).toLocaleString()}` : "never recorded",
            c.status ? `status: ${c.status}` : "",
            c.error ? `error: ${c.error}` : "",
          ]
            .filter(Boolean)
            .join(" · ")}
        >
          <span className={`w-1.5 h-1.5 rounded-full ${dotCls(c.status)}`} />
          <span className="text-foreground/80 font-medium">{c.label}</span>
          <span className="font-tabular">{relativeAge(c.finishedAt ?? c.startedAt)}</span>
        </span>
      ))}
      {(data.eventActuals ?? []).map((ea) => (
        <span
          key={ea.kind}
          className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground"
          title={`${ea.kind} releases logged: ${ea.total ?? "—"} total, ${ea.withActual ?? "—"} with actuals captured`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              ea.withActual != null && ea.withActual > 0 ? "bg-emerald-500" : "bg-amber-500"
            }`}
          />
          <span className="text-foreground/80 font-medium">
            {ea.kind === "consensus" ? "Real-forecast actuals" : "Proxy actuals"}
          </span>
          <span className="font-tabular">
            {ea.withActual ?? "—"} captured
            {ea.latestActualAt ? ` · latest ${relativeAge(ea.latestActualAt)}` : ""}
          </span>
        </span>
      ))}
      {data.snapshot && (
        <span className="text-[11px] text-muted-foreground ml-auto font-tabular">
          snapshot {relativeAge(data.snapshot.at)} · {data.snapshot.source}
        </span>
      )}
    </div>
  );
}
