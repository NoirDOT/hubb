"use client";

/**
 * EnvStatusPanel
 *
 * A prominent panel shown on the Hub showing the status of EVERY env var the
 * macro pipeline uses (15+ keys). Hits GET /api/quant-macro/env-audit.
 *
 * Shows:
 *   - Green dot + "All required keys configured" when everything is OK
 *   - Red panel listing every missing/invalid/placeholder key with a clear
 *     message + docs link when anything is broken
 *   - Amber panel for optional keys that are missing (the feature degrades
 *     but the pipeline still works)
 *
 * This is the visible counterpart to the engine's `degradations` array —
 * the user never has to guess why a feature is producing stale data.
 */

import { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, AlertTriangle, ExternalLink, RefreshCw } from "lucide-react";
import { useQuery } from "@tanstack/react-query";

interface EnvKeyCheck {
  name: string;
  envVar: string;
  category: "required" | "optional" | "flag";
  feature: string;
  status: "ok" | "missing" | "invalid" | "placeholder";
  detail?: string;
  docsUrl?: string;
  present: boolean;
}

interface EnvAuditResult {
  keys: EnvKeyCheck[];
  allRequiredConfigured: boolean;
  generatedAt: string;
  summary: { ok: number; missing: number; invalid: number; placeholder: number };
}

const STATUS_STYLES: Record<EnvKeyCheck["status"], { color: string; label: string }> = {
  ok: { color: "text-emerald-400", label: "OK" },
  missing: { color: "text-rose-400", label: "MISSING" },
  invalid: { color: "text-amber-400", label: "INVALID FORMAT" },
  placeholder: { color: "text-amber-400", label: "PLACEHOLDER" },
};

export function EnvStatusPanel() {
  const { data, isLoading, error, refetch, isFetching } = useQuery<EnvAuditResult>({
    queryKey: ["env-audit"],
    queryFn: async () => {
      const res = await fetch("/api/quant-macro/env-audit");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
    staleTime: 60_000, // refresh every 1min
  });

  if (isLoading) {
    return (
      <div className="rounded-lg border border-white/10 bg-white/5 p-4 text-sm text-white/50">
        Checking env configuration...
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="rounded-lg border border-rose-500/40 bg-rose-500/5 p-4">
        <div className="flex items-start gap-2 text-sm">
          <AlertCircle size={16} className="text-rose-400 shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold text-rose-200">Env audit failed to load</div>
            <div className="text-white/60 text-xs mt-1">{error?.message}</div>
            <button
              onClick={() => refetch()}
              className="mt-2 text-xs underline text-rose-300 hover:text-rose-200"
            >
              Retry
            </button>
          </div>
        </div>
      </div>
    );
  }

  const required = data.keys.filter((k) => k.category === "required");
  const optional = data.keys.filter((k) => k.category === "optional");
  const flags = data.keys.filter((k) => k.category === "flag");

  const brokenRequired = required.filter((k) => k.status !== "ok");
  const brokenOptional = optional.filter((k) => k.status !== "ok");

  // If everything is OK, show a compact green confirmation
  if (brokenRequired.length === 0 && brokenOptional.length === 0) {
    return (
      <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-4">
        <div className="flex items-center gap-2 text-sm">
          <CheckCircle2 size={16} className="text-emerald-400" />
          <span className="font-semibold text-emerald-200">All required keys configured</span>
          <span className="text-white/40 text-xs">
            ({data.summary.ok} OK, {flags.length} flags)
          </span>
          <button
            onClick={() => refetch()}
            disabled={isFetching}
            className="ml-auto text-xs text-white/40 hover:text-white/60 disabled:opacity-50"
            title="Re-check env status"
          >
            <RefreshCw size={12} className={isFetching ? "animate-spin" : ""} />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-rose-500/40 bg-rose-500/5 p-4 space-y-3">
      <div className="flex items-center gap-2 text-sm">
        <AlertCircle size={16} className="text-rose-400" />
        <span className="font-semibold text-rose-200">
          {brokenRequired.length > 0
            ? `${brokenRequired.length} required ${brokenRequired.length === 1 ? "key" : "keys"} not configured — pipeline is producing stale/fallback data`
            : `${brokenOptional.length} optional ${brokenOptional.length === 1 ? "key" : "keys"} missing — some features degraded`}
        </span>
        <button
          onClick={() => refetch()}
          disabled={isFetching}
          className="ml-auto text-xs text-white/40 hover:text-white/60 disabled:opacity-50"
          title="Re-check env status"
        >
          <RefreshCw size={12} className={isFetching ? "animate-spin" : ""} />
        </button>
      </div>

      {/* Required keys (broken) */}
      {brokenRequired.length > 0 && (
        <div className="space-y-2">
          <div className="text-xs font-semibold text-rose-300 uppercase tracking-wide">
            Required — blocking the macro pipeline
          </div>
          {brokenRequired.map((k) => (
            <KeyRow key={k.envVar} k={k} />
          ))}
        </div>
      )}

      {/* Optional keys (broken) */}
      {brokenOptional.length > 0 && (
        <div className="space-y-2">
          <div className="text-xs font-semibold text-amber-300 uppercase tracking-wide">
            Optional — feature degrades silently
          </div>
          {brokenOptional.map((k) => (
            <KeyRow key={k.envVar} k={k} />
          ))}
        </div>
      )}

      <div className="text-xs text-white/40 pt-2 border-t border-white/10">
        After fixing keys in <code className="text-white/60">.env</code>, restart your dev server
        (`bun run dev`) then re-check.
      </div>
    </div>
  );
}

function KeyRow({ k }: { k: EnvKeyCheck }) {
  const style = STATUS_STYLES[k.status];
  return (
    <div className="flex items-start gap-2 text-xs bg-black/30 rounded-md p-2.5 border border-white/5">
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-mono font-semibold text-white/80">{k.envVar}</span>
          <span className={`${style.color} font-semibold`}>{style.label}</span>
          <span className="text-white/40">— {k.feature}</span>
        </div>
        {k.detail && (
          <div className="text-white/60 mt-1 text-[11px] leading-relaxed">{k.detail}</div>
        )}
        {k.docsUrl && (
          <a
            href={k.docsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300 mt-1.5 text-[11px]"
          >
            Get a key <ExternalLink size={10} />
          </a>
        )}
      </div>
    </div>
  );
}
