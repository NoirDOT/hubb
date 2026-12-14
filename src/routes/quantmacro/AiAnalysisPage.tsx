"use client";
import { normalizeMacroDataSource } from "@/lib/quant-macro/data-source";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Loader2,
  Sparkles,
  History,
  Send,
  Star,
  RefreshCw,
  ChevronRight,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Brain,
  Target,
  ShieldAlert,
  Gauge,
  Lightbulb,
  ExternalLink,
  Columns,
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import type { MacroData } from "@/types/quant-macro";
import { cn } from "@/lib/utils";
import ReactMarkdown from "react-markdown";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useRealtimeClient } from "@/hooks/useRealtimeClient";
import { useRealtimeProgress } from "@/hooks/useRealtimeProgress";

// ─── Local types (mirror the API response shape) ───────────────────────────

type LensId =
  | "general"
  | "risk"
  | "carry"
  | "commodity"
  | "em"
  | "positioning";

interface LensDef {
  id: LensId;
  label: string;
  blurb: string;
}

const LENSES: LensDef[] = [
  { id: "general", label: "General Macro", blurb: "Full-spectrum macro read." },
  { id: "risk", label: "Risk On/Off", blurb: "Regime & tripwires." },
  { id: "carry", label: "Carry & Rates", blurb: "Rate differentials, CB bias." },
  { id: "commodity", label: "Commodity Bloc", blurb: "AUD/CAD/NZD/NOK vs commodities." },
  { id: "em", label: "Emerging Markets", blurb: "EM FX stress, USD, flows." },
  { id: "positioning", label: "Positioning & COT", blurb: "CFTC extremes, squeeze risk." },
];

// ─── A/B prompt variant selector (mirrors lib/quant-macro/ai-briefing.ts) ──
// The variant is persisted on the QmAiBriefing row so the A/B Variants page
// can bucket historical briefings. Default is "balanced" (the historical
// multi-pass synthesis prompt) so the page's behaviour is unchanged unless
// the user explicitly picks a different style.

type PromptVariant = "concise" | "balanced" | "detailed";

const PROMPT_VARIANT_OPTIONS: { id: PromptVariant; label: string; blurb: string }[] = [
  { id: "concise", label: "Concise", blurb: "Terse bullets, no preamble" },
  { id: "balanced", label: "Balanced", blurb: "Default sectioned markdown" },
  { id: "detailed", label: "Detailed", blurb: "Long-form reasoning + citations" },
];

interface Pattern {
  type: string;
  title: string;
  description: string;
  evidence: string[];
  confidence: number;
  implications: string;
}

interface RegimeClassification {
  primary: string;
  secondary: string;
  confidence: number;
  drivers: string[];
  shiftTriggers: string[];
  narrative: string;
}

interface Validation {
  output: string;
  verdict: "agree" | "disagree" | "partial";
  reasoning: string;
  correctedValue?: string;
}

interface SetupCard {
  pair: string;
  direction: "LONG" | "SHORT";
  thesis: string;
  entryRationale: string;
  keyLevels: string;
  riskFlags: string[];
  confidence: number;
  timeHorizon: string;
}

interface FollowupTurn {
  role: "user" | "assistant";
  content: string;
  at: string;
}

interface BriefingResult {
  id: string | null;
  lens: LensId;
  question: string;
  dataSource: "live" | "sample";
  snapshotAt: string;
  patterns: Pattern[];
  regime: RegimeClassification;
  validations: Validation[];
  setups: SetupCard[];
  briefing: string;
  modelUsed: string;
  passes: Array<{ name: string; ok: boolean; ms: number; error?: string }>;
  totalMs?: number;
  /** A/B variant used for the synthesis pass. Mirrors the API response. */
  promptVariant?: PromptVariant;
  /** Best-effort token estimate from the synthesis pass. */
  totalTokens?: number;
}

interface BriefingListItem {
  id: string;
  createdAt: string;
  lens: string;
  question: string;
  dataSource: string;
  snapshotAt: string;
  regimeLabel: string | null;
  userRating: number | null;
  setupsCount: number;
  briefingExcerpt: string;
}

// ─── Multi-pass stage labels (for the progress UI) ─────────────────────────

const PIPELINE_STAGES = [
  { key: "pattern-discovery", label: "Pattern discovery", icon: Brain },
  { key: "regime-classification", label: "Regime classification", icon: Gauge },
  { key: "engine-validation", label: "Engine validation", icon: ShieldAlert },
  { key: "synthesis", label: "Final synthesis", icon: Sparkles },
];

// ─── Helpers ───────────────────────────────────────────────────────────────

function fmtScore(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  const sign = n > 0 ? "+" : "";
  return sign + n.toFixed(3);
}

function regimeColor(label: string): string {
  if (label === "RISK_ON") return "text-positive";
  if (label === "RISK_OFF") return "text-negative";
  if (label === "TRANSITION") return "text-amber-500";
  return "text-foreground";
}

function confidenceColor(c: number): string {
  if (c >= 70) return "text-positive";
  if (c >= 45) return "text-amber-500";
  return "text-negative";
}

function verdictStyle(v: Validation["verdict"]): {
  icon: typeof CheckCircle2;
  cls: string;
  label: string;
} {
  if (v === "agree")
    return { icon: CheckCircle2, cls: "text-positive", label: "AGREE" };
  if (v === "disagree")
    return { icon: XCircle, cls: "text-negative", label: "DISAGREE" };
  return { icon: AlertTriangle, cls: "text-amber-500", label: "PARTIAL" };
}

function fmtRelative(iso: string): string {
  try {
    const d = new Date(iso);
    const now = Date.now();
    const diff = now - d.getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return "just now";
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    const days = Math.floor(hrs / 24);
    return `${days}d ago`;
  } catch {
    return iso;
  }
}

// ─── Markdown component map ────────────────────────────────────────────────

const mdComponents = {
  h1: ({ children }: any) => (
    <h3 className="font-serif text-xl text-foreground mt-6 mb-2 first:mt-0">{children}</h3>
  ),
  h2: ({ children }: any) => (
    <h3 className="font-serif text-lg text-foreground mt-5 mb-2 first:mt-0">{children}</h3>
  ),
  h3: ({ children }: any) => (
    <h4 className="font-serif text-base text-foreground mt-4 mb-1.5 first:mt-0">{children}</h4>
  ),
  h4: ({ children }: any) => (
    <h5 className="font-serif text-sm text-foreground mt-3 mb-1">{children}</h5>
  ),
  p: ({ children }: any) => (
    <p className="text-sm text-foreground leading-relaxed mb-3">{children}</p>
  ),
  ul: ({ children }: any) => (
    <ul className="text-sm text-foreground space-y-1 mb-3 list-disc list-inside">{children}</ul>
  ),
  ol: ({ children }: any) => (
    <ol className="text-sm text-foreground space-y-1 mb-3 list-decimal list-inside">{children}</ol>
  ),
  li: ({ children }: any) => <li className="text-foreground leading-relaxed">{children}</li>,
  strong: ({ children }: any) => (
    <strong className="font-semibold text-foreground">{children}</strong>
  ),
  em: ({ children }: any) => <em className="text-muted-foreground">{children}</em>,
  code: ({ children }: any) => (
    <code className="font-serif text-xs bg-muted/60 px-1 py-0.5 text-foreground">{children}</code>
  ),
  blockquote: ({ children }: any) => (
    <blockquote className="border-l-2 border-primary pl-3 italic text-muted-foreground mb-3">
      {children}
    </blockquote>
  ),
  hr: () => <hr className="border-border my-4" />,
  a: ({ children, href }: any) => (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="text-primary underline underline-offset-2"
    >
      {children}
    </a>
  ),
};

// ─── Context chip ──────────────────────────────────────────────────────────

function ContextChip({
  label,
  value,
  sub,
  valueClass,
}: {
  label: string;
  value: string;
  sub?: string;
  valueClass?: string;
}) {
  return (
    <div className="border border-border bg-card p-3 min-w-[140px]">
      <p className="text-[10px] uppercase tracking-widest text-muted-foreground">{label}</p>
      <p className={cn("font-serif text-base text-foreground mt-0.5", valueClass)}>{value}</p>
      {sub && <p className="text-[10px] text-muted-foreground mt-0.5">{sub}</p>}
    </div>
  );
}

// ─── Multi-pass progress (shown while generating) ──────────────────────────

function PassProgress({ activeIndex }: { activeIndex: number }) {
  return (
    <div className="space-y-2">
      {PIPELINE_STAGES.map((stage, i) => {
        const done = i < activeIndex;
        const active = i === activeIndex;
        const Icon = stage.icon;
        return (
          <div
            key={stage.key}
            className={cn(
              "flex items-center gap-3 px-3 py-2 border text-sm",
              done && "border-positive/40 bg-positive/5 text-foreground",
              active && "border-primary bg-primary/5 text-foreground",
              !done && !active && "border-border text-muted-foreground"
            )}
          >
            <span
              className={cn(
                "flex items-center justify-center w-6 h-6 shrink-0",
                done && "text-positive",
                active && "text-primary",
                !done && !active && "text-muted-foreground"
              )}
            >
              {done ? (
                <CheckCircle2 size={16} />
              ) : active ? (
                <Loader2 size={16} className="animate-spin" />
              ) : (
                <Icon size={16} />
              )}
            </span>
            <span className="font-medium">{stage.label}</span>
            {active && (
              <span className="ml-auto text-[10px] text-muted-foreground uppercase tracking-wider">
                running
              </span>
            )}
            {done && (
              <span className="ml-auto text-[10px] text-muted-foreground uppercase tracking-wider">
                done
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ─── Setup card ────────────────────────────────────────────────────────────

interface SetupCardViewProps {
  s: SetupCard;
  briefingId: string | null;
  setupIndex: number;
}

function SetupCardView({ s, briefingId, setupIndex }: SetupCardViewProps) {
  const isLong = s.direction === "LONG";
  const { toast } = useToast();
  const [converting, setConverting] = useState(false);
  const [convertedId, setConvertedId] = useState<string | null>(null);

  async function handleConvert() {
    if (!briefingId || converting) return;
    setConverting(true);
    try {
      const res = await fetch(
        `/api/quant-macro/ai-brief/${briefingId}/convert-setup`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ setupIndex }),
        }
      );
      const data = (await res.json()) as
        | {
            success: true;
            ideaId: string;
            warnings: string[];
            idea: { title: string };
          }
        | { success: false; error: string };
      if (data.success) {
        setConvertedId(data.ideaId);
        const warnSuffix =
          data.warnings && data.warnings.length > 0
            ? ` · ${data.warnings.length} warning${
                data.warnings.length === 1 ? "" : "s"
              }`
            : "";
        toast({
          title: "Setup converted to idea",
          description: (
            <span className="flex flex-col gap-1">
              <span>
                New idea: <code className="font-serif">{data.ideaId}</code>
                {warnSuffix}
              </span>
              <button
                type="button"
                onClick={() =>
                  window.dispatchEvent(
                    new CustomEvent("quant-hub:navigate", {
                      detail: { project: "quantmind", section: "ideas" },
                    })
                  )
                }
                className="inline-flex items-center gap-1 text-primary hover:underline underline-offset-2 w-fit"
              >
                View in Quant Mind → Ideas
                <ExternalLink size={11} />
              </button>
            </span>
          ),
          duration: 6000,
        });
      } else {
        toast({
          title: "Convert failed",
          description: data.error || "Unknown error",
          variant: "destructive",
          duration: 5000,
        });
      }
    } catch (e: unknown) {
      toast({
        title: "Convert failed",
        description: e instanceof Error ? e.message : "Network error",
        variant: "destructive",
        duration: 5000,
      });
    } finally {
      setConverting(false);
    }
  }

  return (
    <div className="border border-border bg-card p-4 flex flex-col">
      <div className="flex items-start justify-between gap-2 mb-2">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-serif text-lg text-foreground">{s.pair}</span>
            <span
              className={cn(
                "text-[10px] uppercase tracking-wider px-1.5 py-0.5 border font-medium",
                isLong
                  ? "border-positive/40 text-positive"
                  : "border-negative/40 text-negative"
              )}
            >
              {s.direction}
            </span>
            <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-border text-muted-foreground">
              {s.timeHorizon}
            </span>
          </div>
        </div>
        <div className="text-right">
          <p className="text-[10px] uppercase tracking-widest text-muted-foreground">Conf</p>
          <p className={cn("font-serif text-lg", confidenceColor(s.confidence))}>
            {s.confidence}
          </p>
        </div>
      </div>
      <p className="text-sm text-foreground mb-2">{s.thesis}</p>
      <div className="space-y-1.5 text-xs flex-1">
        <div>
          <span className="text-muted-foreground uppercase tracking-wider">Entry: </span>
          <span className="text-foreground">{s.entryRationale}</span>
        </div>
        <div>
          <span className="text-muted-foreground uppercase tracking-wider">Levels: </span>
          <span className="text-foreground font-serif">{s.keyLevels}</span>
        </div>
        {s.riskFlags.length > 0 && (
          <div>
            <span className="text-muted-foreground uppercase tracking-wider">Risks: </span>
            <span className="text-amber-600 dark:text-amber-400">
              {s.riskFlags.join(" · ")}
            </span>
          </div>
        )}
      </div>
      <div className="mt-3 pt-3 border-t border-border">
        {convertedId ? (
          <button
            type="button"
            onClick={() =>
              window.dispatchEvent(
                new CustomEvent("quant-hub:navigate", {
                  detail: { project: "quantmind", section: "ideas" },
                })
              )
            }
            className="w-full inline-flex items-center justify-center gap-1.5 text-[11px] font-medium text-primary hover:underline underline-offset-2 py-1"
          >
            <ExternalLink size={12} />
            View in Quant Mind → Ideas
          </button>
        ) : (
          <button
            type="button"
            onClick={handleConvert}
            disabled={!briefingId || converting}
            title={
              !briefingId
                ? "Briefing must be saved before converting a setup"
                : "Convert this setup into a Quant Mind idea"
            }
            className={cn(
              "w-full inline-flex items-center justify-center gap-1.5 text-[11px] font-medium px-2 py-1.5 border transition-colors",
              !briefingId || converting
                ? "border-border text-muted-foreground cursor-not-allowed"
                : "border-border text-foreground hover:bg-muted hover:text-foreground"
            )}
          >
            {converting ? (
              <>
                <Loader2 size={12} className="animate-spin" />
                Converting…
              </>
            ) : (
              <>
                <Lightbulb size={12} />
                Convert to Idea
              </>
            )}
          </button>
        )}
      </div>
    </div>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────

export function AiAnalysisPage() {
  const [macro, setMacro] = useState<MacroData | null>(null);
  const [loadingMacro, setLoadingMacro] = useState(true);
  const [errorMacro, setErrorMacro] = useState(false);
  const [dataSource, setDataSource] = useState<"live" | "snapshot" | "sample">("sample");

  const [history, setHistory] = useState<BriefingListItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const [lens, setLens] = useState<LensId>("general");
  const [question, setQuestion] = useState("");
  // A/B prompt variant — defaults to "balanced" so the existing behaviour
  // is byte-for-byte unchanged until the user picks a different style.
  const [promptVariant, setPromptVariant] = useState<PromptVariant>("balanced");
  const [result, setResult] = useState<BriefingResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [timerStage, setTimerStage] = useState(0);
  const [error, setError] = useState("");
  const [showContext, setShowContext] = useState(false);

  // ─── Realtime progress (socket.io via gateway → port 3030) ─────────────
  // The browser tab gets a per-tab clientId from useRealtimeClient(); the
  // POST /api/quant-macro/ai-brief route sends that same id in the
  // x-qm-client-id header so the server knows which room to broadcast
  // briefing:stage / briefing:complete / briefing:error events to.
  const { clientId } = useRealtimeClient();
  const realtimeEvents = useRealtimeProgress(clientId, [
    "briefing:stage",
    "briefing:complete",
    "briefing:error",
  ]);

  // Derive the latest pipeline stage from the realtime event stream.
  // 0 = nothing yet, 1 = pattern_discovery done, 2 = regime_classification,
  // 3 = engine_validation, 4 = synthesis / complete.
  const realtimeStage = useMemo(() => {
    if (realtimeEvents.length === 0) return 0;
    let stage = 0;
    for (const ev of realtimeEvents) {
      if (ev.event === "briefing:stage") {
        const s = (ev.data as any)?.stage;
        if (s === "pattern_discovery") stage = Math.max(stage, 1);
        else if (s === "regime_classification") stage = Math.max(stage, 2);
        else if (s === "engine_validation") stage = Math.max(stage, 3);
        else if (s === "synthesis") stage = Math.max(stage, 4);
      } else if (ev.event === "briefing:complete") {
        stage = 4;
      }
    }
    return stage;
  }, [realtimeEvents]);

  // Realtime error events arrive before the HTTP 500 response (the route
  // emits them at the throw site). Surface them immediately so the user
  // sees the error card without waiting for the response body.
  useEffect(() => {
    if (realtimeEvents.length === 0) return;
    const last = realtimeEvents[realtimeEvents.length - 1];
    if (last.event === "briefing:error") {
      const errMsg = (last.data as any)?.error || "Pipeline failed";
      setError(errMsg);
      setLoading(false);
    }
  }, [realtimeEvents]);

  // Effective active stage: prefer realtime, but if no realtime events
  // arrive within 5s of starting, fall back to the timer-driven UI so a
  // broken realtime service doesn't break the feature.
  const activeStage = Math.max(realtimeStage, timerStage);

  // follow-up chat
  const [followups, setFollowups] = useState<FollowupTurn[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [chatLoading, setChatLoading] = useState(false);
  const [chatError, setChatError] = useState("");

  // rating
  const [rating, setRating] = useState<number | null>(null);
  const [ratingSaving, setRatingSaving] = useState(false);

  const chatEndRef = useRef<HTMLDivElement | null>(null);

  // ─── load macro data ──────────────────────────────────────────────────
  async function loadMacro() {
    setLoadingMacro(true);
    setErrorMacro(false);
    try {
      const res = await fetch("/api/quant-macro/macro-data", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      setMacro(json as MacroData);
      setDataSource(normalizeMacroDataSource(json._source));
    } catch {
      setErrorMacro(true);
    } finally {
      setLoadingMacro(false);
    }
  }

  // ─── load history list ────────────────────────────────────────────────
  async function loadHistory() {
    setLoadingHistory(true);
    try {
      const res = await fetch("/api/quant-macro/ai-brief", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      setHistory(json.items ?? []);
    } catch {
      setHistory([]);
    } finally {
      setLoadingHistory(false);
    }
  }

  useEffect(() => {
    loadMacro();
    loadHistory();
  }, []);

  // ─── macro context summary ────────────────────────────────────────────
  const ctx = useMemo(() => {
    if (!macro) {
      return {
        regime: undefined,
        strongest: [] as string[],
        weakest: [] as string[],
        fearGreed: undefined,
        topSetup: undefined as any,
      };
    }
    const composite = macro.composite || {};
    const sorted = Object.entries(composite).sort(
      (a, b) => (b[1] as number) - (a[1] as number)
    );
    const strongest = sorted.slice(0, 3).map(([c, s]) => `${c} ${fmtScore(s as number)}`);
    const weakest = sorted.slice(-3).map(([c, s]) => `${c} ${fmtScore(s as number)}`);
    const topSetup = macro.best_pairs?.[0];
    return {
      regime: macro.regime,
      strongest,
      weakest,
      fearGreed: macro.risk_sentiment?.fear_greed,
      topSetup,
    };
  }, [macro]);

  // ─── timer-driven fallback progress ──────────────────────────────────
  // We only run the timer if realtime events haven't shown up within 5s of
  // starting the run. If realtime events DO arrive, the `activeStage =
  // Math.max(realtimeStage, timerStage)` derivation above picks the higher
  // of the two, so the timer never visually overrides realtime progress.
  useEffect(() => {
    if (!loading) {
      setTimerStage(0);
      return;
    }
    setTimerStage(0);
    // 5s grace period: wait for the first briefing:stage event before
    // starting the timer. If realtime is healthy, this never fires.
    const graceMs = 5000;
    const stageMs = 4200;
    const timers = [
      setTimeout(() => setTimerStage(1), graceMs),
      setTimeout(() => setTimerStage(2), graceMs + stageMs),
      setTimeout(() => setTimerStage(3), graceMs + stageMs * 2),
    ];
    return () => timers.forEach(clearTimeout);
  }, [loading]);

  // ─── generate ─────────────────────────────────────────────────────────
  async function generate() {
    setLoading(true);
    setError("");
    setResult(null);
    setFollowups([]);
    setRating(null);
    setSelectedId(null);
    try {
      const res = await fetch("/api/quant-macro/ai-brief", {
        method: "POST",
        // Pass the per-tab realtime clientId so the server knows which
        // socket.io room to broadcast progress events to. Empty string is
        // fine — the server just skips realtime in that case.
        headers: {
          "Content-Type": "application/json",
          ...(clientId ? { "x-qm-client-id": clientId } : {}),
        },
        body: JSON.stringify({
          lens,
          question: question.trim() || undefined,
          // Thread the A/B prompt variant through to the synthesis pass.
          // The server normalizes this — unknown values fall back to
          // "balanced" — so it's safe to send even if the user somehow
          // picks a value we don't recognize.
          promptVariant,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error || `API ${res.status}`);
      }
      setResult(json as BriefingResult);
      setSelectedId(json.id);
      // refresh history list in the background
      loadHistory();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to generate briefing");
    } finally {
      setLoading(false);
    }
  }

  // ─── load a history item ──────────────────────────────────────────────
  async function loadHistoryItem(id: string) {
    setError("");
    setLoading(false);
    try {
      const res = await fetch(`/api/quant-macro/ai-brief/${id}`, {
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      const r = json as BriefingResult;
      setResult(r);
      setSelectedId(id);
      setLens(r.lens);
      setQuestion(r.question);
      setFollowups((json as any).followups ?? []);
      setRating((json as any).userRating ?? null);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to load briefing");
    }
  }

  // ─── follow-up ────────────────────────────────────────────────────────
  async function sendFollowup() {
    const msg = chatInput.trim();
    if (!msg || !selectedId || chatLoading) return;
    setChatError("");
    setChatInput("");
    // optimistic user turn
    const userTurn: FollowupTurn = {
      role: "user",
      content: msg,
      at: new Date().toISOString(),
    };
    setFollowups((prev) => [...prev, userTurn]);
    setChatLoading(true);
    try {
      const res = await fetch("/api/quant-macro/ai-brief/followup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: selectedId, message: msg }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || `API ${res.status}`);
      // append assistant reply
      setFollowups((prev) => [
        ...prev,
        { role: "assistant", content: json.reply, at: new Date().toISOString() },
      ]);
    } catch (e: unknown) {
      setChatError(e instanceof Error ? e.message : "Follow-up failed");
      // roll back the optimistic user turn on failure
      setFollowups((prev) => prev.filter((t) => t !== userTurn));
    } finally {
      setChatLoading(false);
    }
  }

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [followups, chatLoading]);

  // ─── rating ───────────────────────────────────────────────────────────
  async function submitRating(r: number | null) {
    if (!selectedId) return;
    setRating(r);
    setRatingSaving(true);
    try {
      await fetch(`/api/quant-macro/ai-brief/${selectedId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rating: r }),
      });
      loadHistory();
    } catch {
      /* non-fatal */
    } finally {
      setRatingSaving(false);
    }
  }

  // ─── loading macro gate ───────────────────────────────────────────────
  if (loadingMacro) {
    return (
      <div className="p-6 max-w-5xl">
        <div className="mb-6">
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
            Quant Macro
          </p>
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">
            AI Macro Briefing
          </h1>
        </div>
        <div className="flex items-center justify-center gap-2 border border-border bg-card py-12">
          <Loader2 size={16} className="animate-spin text-muted-foreground" />
          <span className="text-sm text-muted-foreground">Loading macro data…</span>
        </div>
      </div>
    );
  }

  if (errorMacro || !macro) {
    return (
      <div className="p-6 max-w-5xl">
        <div className="mb-6">
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
            Quant Macro
          </p>
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">
            AI Macro Briefing
          </h1>
        </div>
        <div className="border border-destructive/40 bg-destructive/5 p-4 text-center">
          <p className="text-sm text-foreground mb-2">
            Failed to load macro data — try refreshing
          </p>
          <button
            onClick={loadMacro}
            className="text-xs border border-border px-3 py-1.5 text-muted-foreground hover:text-foreground hover:border-foreground transition-colors"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  // ─── main render ──────────────────────────────────────────────────────
  return (
    <div className="flex h-full">
      {/* ── Left: history sidebar (in-page) ── */}
      <aside className="w-64 shrink-0 border-r border-border bg-background/50 hidden lg:flex flex-col">
        <div className="px-4 py-3 border-b border-border flex items-center justify-between">
          <div className="flex items-center gap-2">
            <History size={14} className="text-muted-foreground" />
            <span className="text-xs uppercase tracking-widest text-muted-foreground">
              Briefing history
            </span>
          </div>
          <button
            onClick={loadHistory}
            className="text-muted-foreground hover:text-foreground"
            title="Refresh history"
          >
            <RefreshCw size={12} className={loadingHistory ? "animate-spin" : ""} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto">
          {history.length === 0 && !loadingHistory ? (
            <div className="p-4 text-xs text-muted-foreground text-center">
              No briefings yet.
              <br />
              Generate one to start.
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {history.map((h) => (
                <li key={h.id}>
                  <button
                    onClick={() => loadHistoryItem(h.id)}
                    className={cn(
                      "w-full text-left px-4 py-3 transition-colors border-l-2",
                      selectedId === h.id
                        ? "bg-foreground/8 border-foreground"
                        : "border-transparent hover:bg-foreground/4"
                    )}
                  >
                    <div className="flex items-center gap-1.5 mb-1">
                      <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
                        {h.lens}
                      </span>
                      {h.regimeLabel && (
                        <span
                          className={cn(
                            "text-[10px] uppercase tracking-wider px-1 border",
                            h.regimeLabel === "RISK_ON"
                              ? "border-positive/40 text-positive"
                              : h.regimeLabel === "RISK_OFF"
                                ? "border-negative/40 text-negative"
                                : "border-border text-muted-foreground"
                          )}
                        >
                          {h.regimeLabel}
                        </span>
                      )}
                      {h.userRating != null && (
                        <span className="ml-auto text-[10px] text-amber-500">
                          {"★".repeat(h.userRating)}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-foreground line-clamp-2 mb-1">
                      {h.question || h.briefingExcerpt || "(no focus)"}
                    </p>
                    <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
                      <span>{fmtRelative(h.createdAt)}</span>
                      <span>·</span>
                      <span>{h.setupsCount} setups</span>
                      <span>·</span>
                      <span>{h.dataSource}</span>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>

      {/* ── Right: analyst workspace ── */}
      <div className="flex-1 overflow-y-auto">
        <div className="p-6 max-w-5xl">
          {/* header */}
          <div className="mb-6">
            <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
              Quant Macro
            </p>
            <div className="flex items-start justify-between gap-3">
              <h1 className="font-serif text-2xl md:text-3xl text-foreground">
                AI Macro Briefing
              </h1>
              {dataSource === "live" ? (
                <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-emerald-500/40 text-emerald-600 dark:text-emerald-400">
                  Live data
                </span>
              ) : (
                <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-amber-500/40 text-amber-600 dark:text-amber-400">
                  {dataSource === "snapshot" ? "Snapshot data" : "Sample data"}
                </span>
              )}
            </div>
            <p className="text-sm text-muted-foreground mt-2 max-w-2xl">
              Multi-pass pipeline: pattern discovery → regime classification →
              engine validation → synthesis. Gemini analyzes the raw data,
              checks the engine&apos;s work, and extracts structured setups.
            </p>
          </div>

          {/* context chips */}
          <section className="mb-6">
            <button
              onClick={() => setShowContext((v) => !v)}
              className="text-xs text-muted-foreground hover:text-foreground underline underline-offset-2 mb-3"
            >
              {showContext ? "Hide" : "Show"} macro context
            </button>
            {showContext && (
              <div className="flex flex-wrap gap-2 mb-2">
                <ContextChip
                  label="Regime"
                  value={ctx.regime?.regime_label || "—"}
                  sub={`VIX ${ctx.regime?.vix ?? "—"} · HY Spread ${ctx.regime?.hy_oas ?? "—"}`}
                  valueClass={regimeColor(ctx.regime?.regime_label || "")}
                />
                <ContextChip
                  label="Fear & Greed"
                  value={`${(ctx.fearGreed as { value: number; label: string } | undefined)?.value ?? (typeof ctx.fearGreed === "number" ? ctx.fearGreed : "—")}`}
                  sub={(ctx.fearGreed as { value: number; label: string } | undefined)?.label || ""}
                />
                <ContextChip
                  label="Strongest"
                  value={ctx.strongest.join(" · ")}
                  sub="top 3 composite"
                  valueClass="text-positive"
                />
                <ContextChip
                  label="Weakest"
                  value={ctx.weakest.join(" · ")}
                  sub="bottom 3 composite"
                  valueClass="text-negative"
                />
                {ctx.topSetup && (
                  <ContextChip
                    label="Top Setup"
                    value={ctx.topSetup.pair}
                    sub={`diff ${ctx.topSetup.score_diff} · ${ctx.topSetup.confidence}`}
                  />
                )}
              </div>
            )}
          </section>

          {/* lens selector */}
          <section className="mb-6">
            <label className="block text-[11px] uppercase tracking-widest text-muted-foreground mb-2">
              Analysis lens
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {LENSES.map((l) => (
                <button
                  key={l.id}
                  onClick={() => setLens(l.id)}
                  disabled={loading}
                  className={cn(
                    "text-left px-3 py-2 border transition-colors",
                    lens === l.id
                      ? "border-primary bg-primary/5"
                      : "border-border hover:border-foreground/40",
                    loading && "opacity-60 cursor-not-allowed"
                  )}
                >
                  <p className="text-xs font-medium text-foreground">{l.label}</p>
                  <p className="text-[10px] text-muted-foreground mt-0.5">{l.blurb}</p>
                </button>
              ))}
            </div>
          </section>

          {/* question */}
          <section className="mb-6">
            <label className="block text-[11px] uppercase tracking-widest text-muted-foreground mb-2">
              Optional focus / question
            </label>
            <textarea
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              rows={2}
              placeholder="e.g. Focus on JPY pairs, or What's the best risk-off setup?"
              className="w-full border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary resize-y"
              disabled={loading}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  generate();
                }
              }}
            />
            <div className="flex items-center gap-3 mt-3 flex-wrap">
              <button
                onClick={generate}
                disabled={loading}
                className={cn(
                  "inline-flex items-center gap-2 px-4 py-2 border text-sm font-medium",
                  loading
                    ? "border-border text-muted-foreground cursor-wait"
                    : "border-primary bg-primary text-primary-foreground hover:opacity-90"
                )}
              >
                {loading ? (
                  <>
                    <Loader2 size={14} className="animate-spin" />
                    Analyzing…
                  </>
                ) : (
                  <>
                    <Sparkles size={14} />
                    {result ? "Regenerate briefing" : "Run multi-pass analysis"}
                  </>
                )}
              </button>
              {/* A/B variant selector — lets the user pick which synthesis
                  prompt style to run for a single-shot analysis. Default
                  "balanced" preserves the historical behaviour. Compares
                  side-by-side across all three is available on the A/B
                  Variants page (sidebar entry "A/B Variants"). */}
              <div className="flex items-center gap-1.5">
                <Columns
                  size={12}
                  className="text-muted-foreground"
                  aria-hidden
                />
                <label
                  htmlFor="prompt-variant-select"
                  className="text-[10px] uppercase tracking-widest text-muted-foreground"
                >
                  Variant
                </label>
                <Select
                  value={promptVariant}
                  onValueChange={(v) =>
                    setPromptVariant(v as PromptVariant)
                  }
                  disabled={loading}
                >
                  <SelectTrigger
                    id="prompt-variant-select"
                    className="h-8 w-[130px] text-xs border-border bg-card"
                    aria-label="Prompt variant"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PROMPT_VARIANT_OPTIONS.map((v) => (
                      <SelectItem
                        key={v.id}
                        value={v.id}
                        className="text-xs"
                      >
                        <span className="flex flex-col">
                          <span className="font-medium">{v.label}</span>
                          <span className="text-[10px] text-muted-foreground">
                            {v.blurb}
                          </span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {!loading && (
                <span className="text-[11px] text-muted-foreground">
                  ⌘/Ctrl + Enter to run
                </span>
              )}
            </div>
          </section>

          {/* multi-pass progress */}
          {loading && (
            <section className="mb-6">
              <div className="border border-border bg-card p-4">
                <p className="text-[11px] uppercase tracking-widest text-muted-foreground mb-3">
                  Pipeline progress
                </p>
                <PassProgress activeIndex={activeStage} />
                <p className="text-[11px] text-muted-foreground mt-3">
                  Pass 1 (data shaping) already complete. Four AI passes remain —
                  this typically takes 20-40s.
                </p>
              </div>
            </section>
          )}

          {/* error */}
          {error && !loading && (
            <section className="mb-6">
              <div className="border border-destructive/60 bg-destructive/5 p-4">
                <div className="flex items-start gap-3">
                  <AlertTriangle size={16} className="text-destructive mt-0.5 shrink-0" />
                  <div className="flex-1">
                    <p className="font-serif text-base text-foreground mb-1">
                      Pipeline failed
                    </p>
                    <p className="text-sm text-muted-foreground break-words">{error}</p>
                    <p className="text-[11px] text-muted-foreground mt-2">
                      Most common cause: <code className="font-serif bg-muted/60 px-1">GEMINI_API_KEY</code>{" "}
                      not set in <code className="font-serif bg-muted/60 px-1">.env</code>. Get one at{" "}
                      <a
                        href="https://aistudio.google.com/app/apikey"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-primary underline underline-offset-2"
                      >
                        aistudio.google.com
                      </a>
                      .
                    </p>
                    <button
                      onClick={generate}
                      className="mt-3 inline-flex items-center gap-2 px-3 py-1.5 border border-foreground text-foreground text-xs hover:bg-foreground hover:text-background"
                    >
                      Retry
                    </button>
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* result: regime + patterns + validations + briefing + setups */}
          {result && !error && (
            <>
              {/* regime call */}
              <section className="mb-6">
                <div className="border border-border bg-card p-4">
                  <div className="flex items-center gap-2 mb-3">
                    <Gauge size={14} className="text-muted-foreground" />
                    <h2 className="font-serif text-base text-foreground">
                      Regime classification
                    </h2>
                    <span className="ml-auto text-[10px] uppercase tracking-wider text-muted-foreground">
                      AI pass 3
                    </span>
                  </div>
                  <div className="flex flex-wrap items-baseline gap-3 mb-2">
                    <span
                      className={cn(
                        "font-serif text-xl",
                        regimeColor(result.regime.primary)
                      )}
                    >
                      {result.regime.primary}
                    </span>
                    {result.regime.secondary && (
                      <span className="text-sm text-muted-foreground">
                        {result.regime.secondary}
                      </span>
                    )}
                    <span className="ml-auto text-right">
                      <span className="text-[10px] uppercase tracking-widest text-muted-foreground">
                        Confidence
                      </span>
                      <span
                        className={cn(
                          "font-serif text-lg ml-2",
                          confidenceColor(result.regime.confidence)
                        )}
                      >
                        {result.regime.confidence}
                      </span>
                    </span>
                  </div>
                  {result.regime.narrative && (
                    <p className="text-sm text-foreground mb-3">
                      {result.regime.narrative}
                    </p>
                  )}
                  <div className="grid sm:grid-cols-2 gap-3 text-xs">
                    <div>
                      <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1">
                        Key drivers
                      </p>
                      <ul className="space-y-1">
                        {result.regime.drivers.map((d, i) => (
                          <li key={i} className="text-foreground flex gap-1.5">
                            <ChevronRight size={12} className="text-muted-foreground mt-0.5 shrink-0" />
                            <span>{d}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1">
                        Regime shift triggers
                      </p>
                      <ul className="space-y-1">
                        {result.regime.shiftTriggers.map((d, i) => (
                          <li
                            key={i}
                            className="text-amber-600 dark:text-amber-400 flex gap-1.5"
                          >
                            <AlertTriangle
                              size={12}
                              className="text-amber-500 mt-0.5 shrink-0"
                            />
                            <span>{d}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              </section>

              {/* patterns */}
              {result.patterns.length > 0 && (
                <section className="mb-6">
                  <div className="flex items-center gap-2 mb-3">
                    <Brain size={14} className="text-muted-foreground" />
                    <h2 className="font-serif text-base text-foreground">
                      Patterns discovered
                    </h2>
                    <span className="text-[10px] uppercase tracking-wider text-muted-foreground ml-auto">
                      AI pass 2 · {result.patterns.length} found
                    </span>
                  </div>
                  <div className="space-y-2">
                    {result.patterns.map((p, i) => (
                      <div key={i} className="border border-border bg-card p-3">
                        <div className="flex items-center gap-2 mb-1">
                          <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-border text-muted-foreground">
                            {p.type}
                          </span>
                          <span className="text-sm font-medium text-foreground">
                            {p.title}
                          </span>
                          <span
                            className={cn(
                              "ml-auto font-serif text-xs",
                              confidenceColor(p.confidence)
                            )}
                          >
                            {p.confidence}
                          </span>
                        </div>
                        <p className="text-sm text-foreground mb-1.5">
                          {p.description}
                        </p>
                        {p.evidence.length > 0 && (
                          <p className="text-[11px] text-muted-foreground mb-1">
                            <span className="uppercase tracking-wider">Evidence: </span>
                            {p.evidence.join(" · ")}
                          </p>
                        )}
                        {p.implications && (
                          <p className="text-[11px] text-muted-foreground">
                            <span className="uppercase tracking-wider">Implications: </span>
                            {p.implications}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* engine validations */}
              {result.validations.length > 0 && (
                <section className="mb-6">
                  <div className="flex items-center gap-2 mb-3">
                    <ShieldAlert size={14} className="text-muted-foreground" />
                    <h2 className="font-serif text-base text-foreground">
                      Engine validation
                    </h2>
                    <span className="text-[10px] uppercase tracking-wider text-muted-foreground ml-auto">
                      AI pass 4 · {result.validations.length} checks
                    </span>
                  </div>
                  <div className="space-y-2">
                    {result.validations.map((v, i) => {
                      const st = verdictStyle(v.verdict);
                      const Icon = st.icon;
                      return (
                        <div key={i} className="border border-border bg-card p-3">
                          <div className="flex items-start gap-2 mb-1">
                            <Icon size={14} className={cn("mt-0.5 shrink-0", st.cls)} />
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 mb-0.5">
                                <span
                                  className={cn(
                                    "text-[10px] uppercase tracking-wider font-medium",
                                    st.cls
                                  )}
                                >
                                  {st.label}
                                </span>
                                <span className="text-[10px] text-muted-foreground">
                                  engine output
                                </span>
                              </div>
                              <p className="text-xs text-muted-foreground font-serif break-words">
                                {v.output}
                              </p>
                            </div>
                          </div>
                          <p className="text-sm text-foreground ml-6 mb-1">
                            {v.reasoning}
                          </p>
                          {v.correctedValue && (
                            <p className="text-[11px] ml-6">
                              <span className="text-muted-foreground uppercase tracking-wider">
                                Suggested:{" "}
                              </span>
                              <span className="text-foreground font-serif">
                                {v.correctedValue}
                              </span>
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* briefing markdown */}
              <section className="mb-6">
                <div className="border border-border bg-card p-5 md:p-6">
                  <div className="flex items-baseline justify-between mb-4 pb-3 border-b border-border gap-2 flex-wrap">
                    <h2 className="font-serif text-lg text-foreground">
                      Macro briefing
                    </h2>
                    <span className="text-[11px] text-muted-foreground flex items-center gap-1.5 flex-wrap">
                      <code className="font-serif text-[10px] bg-muted/60 px-1 py-0.5">
                        variant: {result.promptVariant ?? "balanced"}
                      </code>
                      <span>·</span>
                      <span>AI pass 5 · {result.modelUsed || "gemini"} · {result.totalMs ?? "—"}ms</span>
                    </span>
                  </div>
                  <div className="prose-onspace max-w-none">
                    {/* Disclaimer: the briefing is LLM-generated prose. The
                        cited numbers (VIX, COT, spreads, etc.) come from the
                        LLM, not from a deterministic data source — even though
                        the prompt instructs the model to cite actual numbers
                        from the supplied MacroContextBlob, the model can
                        hallucinate. Numbers shown elsewhere on the page in
                        monospace (instrument readings) come from the engine
                        and are authoritative; numbers in this prose are
                        advisory. Caught in the second audit pass. */}
                    <div className="text-[10px] text-muted-foreground/80 italic mb-3 pb-2 border-b border-border/40">
                      The narrative below is LLM-generated. Numbers cited in the prose
                      may be hallucinated — cross-check against the instrument readings
                      above before relying on any specific figure.
                    </div>
                    <ReactMarkdown components={mdComponents}>
                      {result.briefing || "_(no briefing text)_"}
                    </ReactMarkdown>
                  </div>
                </div>
              </section>

              {/* setup cards */}
              {result.setups.length > 0 && (
                <section className="mb-6">
                  <div className="flex items-center gap-2 mb-3">
                    <Target size={14} className="text-muted-foreground" />
                    <h2 className="font-serif text-base text-foreground">
                      Trade setups
                    </h2>
                    <span className="text-[10px] uppercase tracking-wider text-muted-foreground ml-auto">
                      {result.setups.length} extracted
                    </span>
                  </div>
                  <div className="grid sm:grid-cols-2 gap-3">
                    {result.setups.map((s, i) => (
                      <SetupCardView
                        key={i}
                        s={s}
                        briefingId={result.id}
                        setupIndex={i}
                      />
                    ))}
                  </div>
                </section>
              )}

              {/* rating bar */}
              {selectedId && (
                <section className="mb-6">
                  <div className="border border-border bg-card p-4">
                    <div className="flex items-center gap-3 flex-wrap">
                      <p className="text-[11px] uppercase tracking-widest text-muted-foreground">
                        Rate this briefing
                      </p>
                      <div className="flex items-center gap-1">
                        {[1, 2, 3, 4, 5].map((n) => (
                          <button
                            key={n}
                            onClick={() => submitRating(n)}
                            disabled={ratingSaving}
                            className="p-0.5"
                            title={`${n} star${n > 1 ? "s" : ""}`}
                          >
                            <Star
                              size={16}
                              className={cn(
                                "transition-colors",
                                rating != null && n <= rating
                                  ? "fill-amber-400 text-amber-400"
                                  : "text-muted-foreground hover:text-amber-400"
                              )}
                            />
                          </button>
                        ))}
                      </div>
                      {rating != null && (
                        <button
                          onClick={() => submitRating(null)}
                          disabled={ratingSaving}
                          className="text-[11px] text-muted-foreground hover:text-foreground underline underline-offset-2"
                        >
                          clear
                        </button>
                      )}
                      {ratingSaving && (
                        <Loader2 size={12} className="animate-spin text-muted-foreground" />
                      )}
                      <span className="ml-auto text-[10px] text-muted-foreground">
                        Feedback trains future briefings
                      </span>
                    </div>
                  </div>
                </section>
              )}

              {/* follow-up chat */}
              {selectedId && (
                <section className="mb-6">
                  <div className="border border-border bg-card">
                    <div className="px-4 py-3 border-b border-border flex items-center gap-2">
                      <Brain size={14} className="text-muted-foreground" />
                      <h2 className="font-serif text-base text-foreground">
                        Follow-up
                      </h2>
                      <span className="text-[10px] uppercase tracking-wider text-muted-foreground ml-auto">
                        retains full briefing context
                      </span>
                    </div>
                    {/* chat log */}
                    <div className="max-h-80 overflow-y-auto p-4 space-y-3">
                      {followups.length === 0 && !chatLoading && (
                        <p className="text-xs text-muted-foreground text-center py-4">
                          Ask a follow-up — e.g. &quot;Why is JPY bid here?&quot; or
                          &quot;What would invalidate the EUR/USD long?&quot;
                        </p>
                      )}
                      {followups.map((t, i) => (
                        <div
                          key={i}
                          className={cn(
                            "flex",
                            t.role === "user" ? "justify-end" : "justify-start"
                          )}
                        >
                          <div
                            className={cn(
                              "max-w-[85%] px-3 py-2 text-sm",
                              t.role === "user"
                                ? "bg-primary text-primary-foreground"
                                : "bg-muted/60 text-foreground"
                            )}
                          >
                            {t.role === "assistant" ? (
                              <div className="prose-onspace max-w-none">
                                <ReactMarkdown components={mdComponents}>
                                  {t.content}
                                </ReactMarkdown>
                              </div>
                            ) : (
                              <p className="whitespace-pre-wrap">{t.content}</p>
                            )}
                          </div>
                        </div>
                      ))}
                      {chatLoading && (
                        <div className="flex justify-start">
                          <div className="bg-muted/60 px-3 py-2 flex items-center gap-2">
                            <Loader2 size={12} className="animate-spin text-muted-foreground" />
                            <span className="text-xs text-muted-foreground">
                              thinking…
                            </span>
                          </div>
                        </div>
                      )}
                      <div ref={chatEndRef} />
                    </div>
                    {/* input */}
                    <div className="border-t border-border p-3">
                      {chatError && (
                        <p className="text-xs text-destructive mb-2">{chatError}</p>
                      )}
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={chatInput}
                          onChange={(e) => setChatInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && !e.shiftKey) {
                              e.preventDefault();
                              sendFollowup();
                            }
                          }}
                          placeholder="Ask a follow-up…"
                          disabled={chatLoading}
                          className="flex-1 border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary"
                        />
                        <button
                          onClick={sendFollowup}
                          disabled={chatLoading || !chatInput.trim()}
                          className={cn(
                            "inline-flex items-center gap-1.5 px-3 py-2 border text-sm",
                            chatLoading || !chatInput.trim()
                              ? "border-border text-muted-foreground cursor-not-allowed"
                              : "border-primary bg-primary text-primary-foreground hover:opacity-90"
                          )}
                        >
                          <Send size={14} />
                        </button>
                      </div>
                    </div>
                  </div>
                </section>
              )}
            </>
          )}

          {/* empty state */}
          {!result && !error && !loading && (
            <section className="mb-6">
              <div className="border border-dashed border-border bg-card/50 p-8 text-center">
                <Sparkles size={20} className="mx-auto text-muted-foreground mb-2" />
                <p className="font-serif text-base text-foreground mb-1">
                  No briefing yet
                </p>
                <p className="text-xs text-muted-foreground max-w-md mx-auto">
                  Pick a lens and run the multi-pass analysis. Gemini will
                  discover patterns, classify the regime, validate the engine,
                  and extract trade setups — all from the current macro
                  snapshot.
                </p>
              </div>
            </section>
          )}

          <p className="text-[11px] text-muted-foreground border-t border-border pt-3">
            Macro snapshot: {macro.timestamp} · Multi-pass pipeline via Gemini
            (backend only) · {dataSource === "live" ? "live data" : dataSource === "snapshot" ? "snapshot data" : "sample data"}
          </p>
        </div>
      </div>
    </div>
  );
}

export default AiAnalysisPage;
