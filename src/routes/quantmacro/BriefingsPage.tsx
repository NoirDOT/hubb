"use client";

// ═══════════════════════════════════════════════════════════════════════════
// BriefingsPage — AI Macro Briefing dashboard (Gemini-only, no z-ai fallback)
// ═══════════════════════════════════════════════════════════════════════════
// Calls the REAL 5-pass AI briefing pipeline at /api/quant-macro/ai-brief.
//
// Layout (pepy design system):
//   1. Header + generate control (lens selector + focus question)
//   2. Regime panel — primary/secondary regime + confidence bar + drivers + triggers
//      (FIXED: proper spacing so the regime word doesn't overlap the drivers)
//   3. Cross-asset matrix
//   4. Patterns discovered
//   5. Trade setups
//   6. Scenario triggers
//   7. Full briefing markdown
//   8. Pipeline passes
//   9. Briefing history
// ═══════════════════════════════════════════════════════════════════════════

import { useCallback, useState } from "react";
import ReactMarkdown from "react-markdown";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Activity, AlertTriangle, ArrowDown, ArrowUp, Brain, Calendar,
  CheckCircle2, Clock, Cpu, Gauge, Layers, Loader2, Minus, Play,
  Sparkles, Target, TrendingDown, TrendingUp, XCircle, Zap,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";
import { FollowUpQuestion } from "@/routes/quantmacro/FollowUpQuestion";
import { AiTrackRecordPanel } from "@/routes/quantmacro/AiTrackRecordPanel";

// ─── Types ──────────────────────────────────────────────────────────────────

interface Pattern {
  type: string; title: string; description: string;
  evidence: string[]; confidence: number; implications: string;
}
interface RegimeClassification {
  primary: string; secondary: string; confidence: number;
  drivers: string[]; shiftTriggers: string[]; narrative: string;
}
interface SetupCard {
  pair: string; direction: "LONG" | "SHORT"; thesis: string;
  entryRationale: string; keyLevels: string; riskFlags: string[];
  confidence: number; timeHorizon: string;
}
interface ScenarioTrigger {
  condition: string; threshold: string; newRegime: string;
  action: string; reasoning?: string;
}
interface CrossAssetRow {
  asset: string; level: string; change1d: string; change1w: string; reading: string;
}
interface BriefingListItem {
  id: string; createdAt: string; lens: string; question: string;
  dataSource: string; snapshotAt: string; regimeLabel: string | null;
  userRating: number | null; setupsCount: number; briefingExcerpt: string;
  promptVariant: string | null;
  patterns?: Pattern[];
  regime?: RegimeClassification;
  setups?: SetupCard[];
  scenarios?: ScenarioTrigger[];
  crossAssetMatrix?: CrossAssetRow[];
}
interface BriefingDetail extends BriefingListItem {
  briefing: string; modelUsed: string;
  passes: Array<{ name: string; ok: boolean; ms: number; error?: string }>;
  totalTokens?: number; promptVariant: string;
}

const LENSES = [
  { id: "general", label: "General Macro", blurb: "Full-spectrum macro read" },
  { id: "risk", label: "Risk On/Off", blurb: "Regime + tripwires" },
  { id: "carry", label: "Carry & Rates", blurb: "Rate differentials + CB bias" },
  { id: "commodity", label: "Commodity", blurb: "Commodity-linked FX" },
  { id: "cot", label: "COT Positioning", blurb: "Crowded longs/shorts" },
  { id: "sentiment", label: "Sentiment", blurb: "Risk appetite + news flow" },
] as const;

// ─── Helpers ────────────────────────────────────────────────────────────────

function fmtTimeAgo(iso: string): string {
  const d = new Date(iso).getTime();
  if (isNaN(d)) return "—";
  const min = Math.floor((Date.now() - d) / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return `${Math.floor(hr / 24)}d ago`;
}
function regimeColor(label: string): string {
  const r = (label || "").toUpperCase();
  if (r.includes("RISK_ON")) return "var(--stem)";
  if (r.includes("RISK_OFF")) return "var(--loss)";
  return "var(--copper)";
}
function regimeWord(label: string): string {
  const r = (label || "").toUpperCase();
  if (r.includes("RISK_ON")) return "RISK ON";
  if (r.includes("RISK_OFF")) return "RISK OFF";
  if (r.includes("NEUTRAL")) return "NEUTRAL";
  return label || "—";
}
function changeColor(change: string): string {
  if (!change) return "var(--ink-2)";
  const n = parseFloat(change.replace(/[^0-9.-]/g, ""));
  if (isNaN(n)) return "var(--ink-2)";
  if (n > 0) return "var(--stem)";
  if (n < 0) return "var(--loss)";
  return "var(--ink-2)";
}
function changeIcon(change: string) {
  if (!change) return <Minus size={11} />;
  const n = parseFloat(change.replace(/[^0-9.-]/g, ""));
  if (isNaN(n)) return <Minus size={11} />;
  if (n > 0) return <ArrowUp size={11} />;
  if (n < 0) return <ArrowDown size={11} />;
  return <Minus size={11} />;
}
// The API stores confidence on a 0–100 scale. Clamp it to that range.
function confidenceBar(conf: number): { pct: number; color: string } {
  const pct = Math.max(0, Math.min(100, Number.isFinite(conf) ? conf : 0));
  const color = pct >= 70 ? "var(--stem)" : pct >= 40 ? "var(--copper)" : "var(--loss)";
  return { pct, color };
}

// ─── Component ───────────────────────────────────────────────────────────────

export function BriefingsPage() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [lens, setLens] = useState<string>("general");
  const [question, setQuestion] = useState("");
  const [generating, setGenerating] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const listQ = useQuery<{ items: BriefingListItem[] }>({
    queryKey: ["quant-macro", "ai-brief", "list"],
    queryFn: async () => {
      const res = await fetch("/api/quant-macro/ai-brief");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
    staleTime: 30_000, refetchOnWindowFocus: false,
  });

  const effectiveId = selectedId ?? listQ.data?.items?.[0]?.id ?? null;
  const detailQ = useQuery<BriefingDetail>({
    queryKey: ["quant-macro", "ai-brief", "detail", effectiveId],
    queryFn: async () => {
      if (!effectiveId) throw new Error("no briefing");
      const res = await fetch(`/api/quant-macro/ai-brief/${encodeURIComponent(effectiveId)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
    enabled: !!effectiveId, staleTime: 60_000, refetchOnWindowFocus: false,
  });

  const handleGenerate = useCallback(async () => {
    if (generating) return;
    setGenerating(true);
    try {
      const res = await fetch("/api/quant-macro/ai-brief", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lens, question: question.trim() || undefined }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || `HTTP ${res.status}`);
      toast({ title: "Briefing generated", description: `Regime: ${regimeWord(d.regimeLabel || "")} · ${d.setupsCount ?? 0} setups` });
      qc.invalidateQueries({ queryKey: ["quant-macro", "ai-brief"] });
      setSelectedId(null);
    } catch (e: unknown) {
      toast({ title: "Briefing failed", description: e instanceof Error ? e.message : "Generation error", variant: "destructive" });
    } finally { setGenerating(false); }
  }, [generating, lens, question, qc, toast]);

  const items = Array.isArray(listQ.data?.items) ? listQ.data!.items : [];
  const briefing = detailQ.data;
  const isLoading = detailQ.isLoading || (listQ.isLoading && !effectiveId);
  const loadError = listQ.isError
    ? (listQ.error instanceof Error ? listQ.error.message : "Could not load briefings")
    : detailQ.isError && effectiveId
      ? (detailQ.error instanceof Error ? detailQ.error.message : "Could not load this briefing")
      : null;

  return (
    <div className="px-3 sm:px-4 lg:px-6 pt-6 pb-16 max-w-[1400px] mx-auto">
      {/* Header */}
      <div className="mb-5">
        <span className="pepy-label">QUANT MACRO · AI BRIEFING</span>
        <h1 className="pepy-heading-lg m-0 mt-1">AI Macro Briefing</h1>
        <p className="pepy-subtitle m-0 mt-2 max-w-[700px]">
          Five-pass Gemini macro analyst. Reads the latest snapshot, hunts for non-obvious patterns,
          classifies the regime, validates the engine, and synthesizes a directional briefing with concrete trade setups.
        </p>
      </div>

      <AiTrackRecordPanel />

      {/* Generate control */}
      <div className="border border-[var(--rule)] rounded-lg p-4 bg-[var(--paper)] mb-5">
        <div className="flex items-center gap-2 mb-3">
          <Sparkles size={14} className="text-[var(--accent)]" />
          <span className="pepy-label">GENERATE NEW BRIEFING</span>
        </div>
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="flex-1">
            <label className="pepy-label block mb-1.5">LENS</label>
            <div className="flex flex-wrap gap-1.5">
              {LENSES.map((l) => (
                <button key={l.id} onClick={() => setLens(l.id)}
                  className={cn("px-2.5 py-1 text-xs rounded border transition-colors",
                    lens === l.id ? "border-[var(--stem)] bg-[var(--stem)] text-[var(--paper)]" : "border-[var(--rule)] text-[var(--ink-2)] hover:border-[var(--ink-2)]")}
                  title={l.blurb}>{l.label}</button>
              ))}
            </div>
          </div>
          <div className="flex-1">
            <label className="pepy-label block mb-1.5">FOCUS QUESTION (OPTIONAL)</label>
            <input value={question} onChange={(e) => setQuestion(e.target.value)}
              placeholder="e.g. Is the JPY carry trade still safe this week?"
              className="w-full border border-[var(--rule)] rounded px-3 py-1.5 text-sm bg-[var(--paper)] font-serif" />
          </div>
          <div className="flex items-end">
            <button onClick={handleGenerate} disabled={generating}
              className={cn("pepy-btn-primary", generating && "opacity-60 cursor-not-allowed")}
              style={{ height: "2.5rem", minWidth: "160px" }}>
              {generating ? <Loader2 size={13} className="animate-spin" /> : <Zap size={13} />}
              <span>{generating ? "Generating…" : "Generate"}</span>
              <span className="pepy-label opacity-70 ml-1">~15s</span>
            </button>
          </div>
        </div>
      </div>

      {/* Loading */}
      {isLoading && (
        <div className="space-y-3">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-60 w-full" />
        </div>
      )}

      {/* Load error — keep this separate from the empty state */}
      {!isLoading && loadError && (
        <div className="border border-red-500/40 bg-red-500/5 rounded-lg p-6 text-center mb-5">
          <h3 className="pepy-heading-md m-0">Could not load briefings</h3>
          <p className="pepy-body-serif m-0 mt-1 text-[var(--ink-2)]">{loadError}</p>
          <button
            onClick={() => { listQ.refetch(); if (effectiveId) detailQ.refetch(); }}
            className="mt-3 text-xs border border-[var(--rule)] px-3 py-1.5 hover:border-[var(--ink-2)]"
          >
            Try again
          </button>
        </div>
      )}

      {/* Empty state */}
      {!isLoading && !briefing && !loadError && (
        <div className="border border-dashed border-[var(--rule)] rounded-lg py-16 flex flex-col items-center gap-3 text-center">
          <Brain size={32} className="text-[var(--ink-2)]" />
          <h3 className="pepy-heading-md m-0">No briefings yet</h3>
          <p className="pepy-body-serif m-0 max-w-[420px] text-[var(--ink-2)]">
            Pick a lens above and click Generate to run the five-pass Gemini macro analyst.
            The first briefing takes ~15 seconds.
          </p>
        </div>
      )}

      {/* Briefing dashboard */}
      {!isLoading && briefing && (
        <div className="space-y-5">
          {/* Meta strip */}
          <div className="flex items-center gap-2 flex-wrap text-xs">
            <span className="pepy-tag"><Calendar size={10} />{fmtTimeAgo(briefing.createdAt)}</span>
            <span className="pepy-tag">{briefing.lens}</span>
            {briefing.promptVariant && <span className="pepy-tag-blue">{briefing.promptVariant}</span>}
            <span className="pepy-tag">{briefing.dataSource}</span>
            {briefing.modelUsed && <span className="pepy-tag"><Cpu size={10} />{briefing.modelUsed}</span>}
            {briefing.totalTokens != null && briefing.totalTokens > 0 && <span className="pepy-tag">~{briefing.totalTokens} tokens</span>}
          </div>

          {/* ── Regime panel — FIXED: proper spacing so the regime word doesn't overlap drivers ── */}
          {briefing.regime && (
            <div className="border border-[var(--rule)] rounded-lg p-5 bg-[var(--paper)]">
              <div className="flex items-center gap-2 mb-4">
                <Gauge size={14} className="text-[var(--accent)]" />
                <span className="pepy-label">REGIME CLASSIFICATION</span>
              </div>
              {/* Regime word + confidence — in a centered row with CLEAR spacing below */}
              <div className="flex flex-col items-center text-center pb-4 mb-4 border-b border-[var(--rule)]">
                <div className="pepy-heading-xl" style={{ color: regimeColor(briefing.regime.primary), lineHeight: 1.2 }}>
                  {regimeWord(briefing.regime.primary)}
                </div>
                {briefing.regime.secondary && (
                  <div className="pepy-label mt-2 text-[var(--ink-2)]">
                    SECONDARY: {regimeWord(briefing.regime.secondary)}
                  </div>
                )}
                {briefing.regime.confidence != null && (() => {
                  const { pct, color } = confidenceBar(briefing.regime.confidence);
                  return (
                    <div className="mt-3" style={{ width: "100%", maxWidth: "200px" }}>
                      <div className="pepy-label mb-1">CONFIDENCE</div>
                      <div className="h-2 rounded-full bg-[var(--rule)] overflow-hidden">
                        <div className="h-full rounded-full transition-all duration-700" style={{ width: `${pct}%`, background: color }} />
                      </div>
                      <div className="pepy-value mt-1 tabular-nums" style={{ color }}>{pct.toFixed(0)}%</div>
                    </div>
                  );
                })()}
              </div>
              {/* Drivers + shift triggers + narrative — in a grid BELOW the regime word with clear separation */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {(briefing.regime.drivers ?? []).length > 0 && (
                  <div>
                    <span className="pepy-label">DRIVERS</span>
                    <div className="flex flex-wrap gap-1.5 mt-2">
                      {(briefing.regime.drivers ?? []).map((d, i) => (
                        <span key={i} className="pepy-tag-green">{d}</span>
                      ))}
                    </div>
                  </div>
                )}
                {(briefing.regime.shiftTriggers ?? []).length > 0 && (
                  <div>
                    <span className="pepy-label">WHAT WOULD FLIP THE REGIME</span>
                    <div className="flex flex-wrap gap-1.5 mt-2">
                      {(briefing.regime.shiftTriggers ?? []).map((t, i) => (
                        <span key={i} className="pepy-tag-orange">{t}</span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
              {briefing.regime.narrative && (
                <p className="pepy-body-serif m-0 mt-4 text-sm">{briefing.regime.narrative}</p>
              )}
            </div>
          )}

          {/* Cross-asset matrix */}
          {briefing.crossAssetMatrix && briefing.crossAssetMatrix.length > 0 && (
            <div className="border border-[var(--rule)] rounded-lg overflow-hidden bg-[var(--paper)]">
              <div className="flex items-center gap-2 px-4 py-2.5 border-b border-[var(--rule)] bg-[var(--paper-2)]">
                <Layers size={14} className="text-[var(--accent)]" />
                <span className="pepy-label">CROSS-ASSET MATRIX</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-[var(--rule)] bg-[var(--paper-2)]">
                      <th className="text-left py-2 px-4 pepy-label">ASSET</th>
                      <th className="text-right py-2 px-4 pepy-label">LEVEL</th>
                      <th className="text-right py-2 px-4 pepy-label">1D</th>
                      <th className="text-right py-2 px-4 pepy-label">1W</th>
                      <th className="text-left py-2 px-4 pepy-label">READING</th>
                    </tr>
                  </thead>
                  <tbody>
                    {briefing.crossAssetMatrix.map((row, i) => (
                      <tr key={i} className="border-b border-[var(--rule)] last:border-b-0 hover:bg-[var(--paper-2)] transition-colors">
                        <td className="py-2 px-4 font-serif font-semibold">{row.asset}</td>
                        <td className="py-2 px-4 text-right font-mono text-xs tabular-nums">{row.level}</td>
                        <td className="py-2 px-4 text-right font-mono text-xs tabular-nums">
                          <span className="inline-flex items-center gap-1" style={{ color: changeColor(row.change1d) }}>{changeIcon(row.change1d)}{row.change1d}</span>
                        </td>
                        <td className="py-2 px-4 text-right font-mono text-xs tabular-nums">
                          <span className="inline-flex items-center gap-1" style={{ color: changeColor(row.change1w) }}>{changeIcon(row.change1w)}{row.change1w}</span>
                        </td>
                        <td className="py-2 px-4 text-xs font-serif text-[var(--ink-2)]">{row.reading}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Patterns */}
          {briefing.patterns && briefing.patterns.length > 0 && (
            <div>
              <div className="flex items-center gap-2 mb-3">
                <Activity size={14} className="text-[var(--accent)]" />
                <span className="pepy-label">PATTERNS DISCOVERED (PASS 2)</span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {briefing.patterns.map((p, i) => {
                  const { pct, color } = confidenceBar(p.confidence);
                  return (
                    <div key={i} className="border border-[var(--rule)] rounded-lg p-4 bg-[var(--paper)]">
                      <div className="flex items-start justify-between gap-2 mb-2">
                        <div className="flex items-center gap-2">
                          <span className="pepy-tag-blue">{p.type}</span>
                          <span className="pepy-value text-sm" style={{ fontWeight: 600 }}>{p.title}</span>
                        </div>
                        <span className="pepy-label tabular-nums" style={{ color }}>{pct.toFixed(0)}%</span>
                      </div>
                      <p className="pepy-body-serif m-0 text-sm">{p.description}</p>
                      {(p.evidence ?? []).length > 0 && (
                        <div className="mt-2">
                          <span className="pepy-label">EVIDENCE</span>
                          <ul className="m-0 mt-1 pl-4 space-y-0.5">
                            {(p.evidence ?? []).map((e, j) => <li key={j} className="text-xs font-serif text-[var(--ink-2)] list-disc">{e}</li>)}
                          </ul>
                        </div>
                      )}
                      {p.implications && <p className="text-xs font-serif text-[var(--ink-2)] mt-2 italic">→ {p.implications}</p>}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Trade setups */}
          {briefing.setups && briefing.setups.length > 0 && (
            <div>
              <div className="flex items-center gap-2 mb-3">
                <Target size={14} className="text-[var(--accent)]" />
                <span className="pepy-label">TRADE SETUPS (PASS 5)</span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {briefing.setups.map((s, i) => {
                  const isLong = s.direction === "LONG";
                  const { pct, color } = confidenceBar(s.confidence);
                  return (
                    <div key={i} className="border border-[var(--rule)] rounded-lg p-4 bg-[var(--paper)]">
                      <div className="flex items-center justify-between mb-2">
                        <span className="pepy-heading-md m-0">{s.pair}</span>
                        <span className={isLong ? "pepy-tag-green" : "pepy-tag-red"}>
                          {isLong ? <TrendingUp size={10} /> : <TrendingDown size={10} />}{s.direction}
                        </span>
                      </div>
                      <p className="pepy-body-serif m-0 text-sm">{s.thesis}</p>
                      {s.keyLevels && <div className="mt-2 text-xs font-mono text-[var(--ink-2)]">{s.keyLevels}</div>}
                      <div className="flex items-center justify-between mt-2">
                        <span className="pepy-label">{s.timeHorizon}</span>
                        <span className="pepy-label tabular-nums" style={{ color }}>{pct.toFixed(0)}% conf</span>
                      </div>
                      {(s.riskFlags ?? []).length > 0 && (
                        <div className="flex flex-wrap gap-1 mt-2">
                          {(s.riskFlags ?? []).map((r, j) => <span key={j} className="pepy-tag-orange"><AlertTriangle size={9} />{r}</span>)}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Scenario triggers */}
          {briefing.scenarios && briefing.scenarios.length > 0 && (
            <div>
              <div className="flex items-center gap-2 mb-3">
                <AlertTriangle size={14} className="text-[var(--copper)]" />
                <span className="pepy-label">WHAT WOULD CHANGE TODAY'S CALL</span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {briefing.scenarios.map((s, i) => (
                  <div key={i} className="border border-[var(--rule)] rounded-lg p-4 bg-[var(--paper)]">
                    <div className="flex items-center gap-1.5 mb-1">
                      <span className="pepy-tag">{s.condition}</span>
                      <span className="text-xs font-mono text-[var(--ink-2)]">{s.threshold}</span>
                    </div>
                    <div className="flex items-center gap-1.5 mb-1">
                      <span className="pepy-label">→</span>
                      <span className="pepy-tag" style={{ color: regimeColor(s.newRegime) }}>{regimeWord(s.newRegime)}</span>
                    </div>
                    <p className="pepy-body-serif m-0 text-sm">{s.action}</p>
                    {s.reasoning && <p className="text-xs font-serif text-[var(--ink-2)] mt-1 italic">{s.reasoning}</p>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Full briefing markdown */}
          {briefing.briefing && (
            <div className="border border-[var(--rule)] rounded-lg bg-[var(--paper)] overflow-hidden">
              <div className="flex items-center justify-between px-4 py-2.5 border-b border-[var(--rule)] bg-[var(--paper-2)]">
                <div className="flex items-center gap-2">
                  <Brain size={14} className="text-[var(--accent)]" />
                  <span className="pepy-label">FULL AI BRIEFING</span>
                </div>
                <button onClick={() => navigator.clipboard.writeText(briefing.briefing)}
                  className="pepy-btn-ghost" style={{ height: "1.5rem", padding: "0 0.5rem", fontSize: "10px" }}>Copy</button>
              </div>
              <div className="px-4 py-4 max-h-[600px] overflow-y-auto">
                <div className="prose prose-sm dark:prose-invert max-w-none
                  [&_h1]:font-serif [&_h1]:text-lg [&_h1]:font-bold [&_h1]:text-[var(--ink)]
                  [&_h2]:font-serif [&_h2]:text-base [&_h2]:font-semibold [&_h2]:text-[var(--ink)] [&_h2]:mt-4 [&_h2]:mb-2
                  [&_h3]:font-serif [&_h3]:text-sm [&_h3]:font-semibold [&_h3]:text-[var(--ink-2)]
                  [&_p]:font-serif [&_p]:text-sm [&_p]:leading-relaxed [&_p]:text-[var(--ink)]
                  [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:text-sm [&_ul]:font-serif
                  [&_li]:text-[var(--ink)] [&_li]:mb-0.5
                  [&_strong]:font-semibold [&_strong]:text-[var(--ink)]
                  [&_code]:font-mono [&_code]:text-xs [&_code]:bg-[var(--paper-2)] [&_code]:px-1 [&_code]:py-0.5 [&_code]:rounded">
                  <ReactMarkdown>{briefing.briefing}</ReactMarkdown>
                </div>
              </div>
            </div>
          )}

          {/* Follow-up Q&A — moved here from the Hub's MarketOutlook per user request.
              Lets the user ask follow-up questions about THIS briefing without
              re-running the 5-pass pipeline. Threads brief context + prior turns. */}
          {briefing.id && <FollowUpQuestion briefingId={briefing.id} />}

          {/* Pipeline passes */}
          {Array.isArray(briefing.passes) && briefing.passes.length > 0 && (
            <div className="border border-[var(--rule)] rounded-lg overflow-hidden bg-[var(--paper)]">
              <div className="flex items-center gap-2 px-4 py-2.5 border-b border-[var(--rule)] bg-[var(--paper-2)]">
                <Cpu size={14} className="text-[var(--accent)]" />
                <span className="pepy-label">PIPELINE PASSES</span>
              </div>
              <div className="divide-y divide-[var(--rule)]">
                {briefing.passes.map((p, i) => (
                  <div key={i} className="flex items-center justify-between px-4 py-2">
                    <div className="flex items-center gap-2">
                      {p.ok ? <CheckCircle2 size={12} className="text-[var(--stem)]" /> : <XCircle size={12} className="text-[var(--loss)]" />}
                      <span className="text-sm font-serif">{p.name}</span>
                      {p.error && <span className="text-xs text-[var(--loss)] font-mono">{p.error}</span>}
                    </div>
                    <span className="pepy-label tabular-nums">{p.ms}ms</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Briefing history */}
      {items.length > 0 && (
        <div className="mt-6">
          <div className="flex items-center gap-2 mb-3">
            <Clock size={14} className="text-[var(--ink-2)]" />
            <span className="pepy-label">BRIEFING HISTORY ({items.length})</span>
          </div>
          <div className="border border-[var(--rule)] rounded-lg bg-[var(--paper)] overflow-hidden max-h-80 overflow-y-auto">
            {items.map((h) => {
              const isActive = h.id === effectiveId;
              return (
                <button key={h.id} onClick={() => setSelectedId(h.id)}
                  className={cn("w-full text-left px-4 py-2.5 border-b border-[var(--rule)] last:border-b-0 transition-colors flex items-center gap-3",
                    isActive ? "bg-[var(--stem)]/10" : "hover:bg-[var(--paper-2)]")}>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-serif font-semibold truncate" style={{ color: isActive ? "var(--stem)" : "var(--ink)" }}>
                        {regimeWord(h.regimeLabel || "—")}
                      </span>
                      <span className="pepy-tag">{h.lens}</span>
                      {h.setupsCount > 0 && <span className="pepy-tag-blue">{h.setupsCount} setups</span>}
                    </div>
                    <p className="text-xs font-serif text-[var(--ink-2)] truncate mt-0.5">{h.briefingExcerpt}</p>
                  </div>
                  <span className="pepy-label tabular-nums shrink-0">{fmtTimeAgo(h.createdAt)}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export default BriefingsPage;
