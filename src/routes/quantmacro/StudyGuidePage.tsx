"use client";

import { STUDY_MODULES, getTodaysModule, type StudyModule } from "@/data/macro-study-guide";
import {
  LEVEL_LABELS,
  MODULE_CHECKS,
  DIAGNOSTIC_QUESTIONS,
  buildFinalAssessment,
  diagnosticLevelFor,
  overallPercent,
  type SocraticQuestion,
} from "@/data/socratic-study";
import { ChevronDown, BookOpen, ArrowLeft, ArrowRight, Brain, Lightbulb, ExternalLink, CheckCircle, GraduationCap, ClipboardCheck, RotateCcw } from "lucide-react";
import { useState, useMemo, useEffect, useRef, Fragment } from "react";
import { cn } from "@/lib/utils";

const STUDY_STORAGE_KEY = "quant-hub-study-socratic-v1";

interface StudyProgress {
  levels: Record<number, number>;
  correctByModule: Record<number, number>;
  lastReviewAt: Record<number, string>;
  level3At: Record<number, string>;
  diagnosticDone: boolean;
  finalPassed: boolean;
  finalScorePct: number | null;
  finalMissed: number[];
}

const EMPTY_PROGRESS: StudyProgress = {
  levels: {},
  correctByModule: {},
  lastReviewAt: {},
  level3At: {},
  diagnosticDone: false,
  finalPassed: false,
  finalScorePct: null,
  finalMissed: [],
};

function levelOf(p: StudyProgress, module: number): number {
  return Math.min(5, Math.max(0, p.levels[module] ?? 0));
}

function daysSince(iso: string | undefined): number {
  if (!iso) return Infinity;
  return (Date.now() - new Date(iso).getTime()) / 86400000;
}

// ─── Recommended learning path ─────────────────────────────────────────────
// Display order only — module numbers/ids stay stable (progress keys,
// Socratic checks, deep links and in-text cross-references depend on them).
// Sequence: foundations → monetary policy → inflation & labour → (bond
// differentials inside Module 3; forward curves/implied policy inside
// Module 2 + the Guided SOFR proxy) → risk sentiment → positioning →
// cross-asset → putting it all together.
const LEARNING_PATH = [0, 1, 2, 3, 13, 4, 11, 5, 7, 8, 9, 14, 6, 10, 15, 16, 12];
const STAGE_BY_MODULE: Record<number, string> = {
  0: "Step 0 · Foundations — skim first",
  1: "Step 0 · Foundations — skim first",
  2: "Step 1 · Monetary policy",
  3: "Step 2 · Inflation & labour markets",
  13: "Step 3 · Forward curves & carry",
  4: "Step 2 · Inflation & labour markets",
  11: "Step 5 · Risk sentiment & haven demand",
  5: "Step 6 · Positioning",
  7: "Step 7 · Cross-asset relationships",
  8: "Step 7 · Cross-asset relationships",
  9: "Step 7 · Cross-asset relationships",
  14: "Step 8 · External balance & the dollar system",
  6: "Putting it all together",
  10: "Putting it all together",
  15: "Putting it all together · Execution",
  16: "Putting it all together · Cycles & liquidity",
  12: "Putting it all together",
};
const PATH_INDEX: Record<number, number> = Object.fromEntries(
  LEARNING_PATH.map((m, i) => [m, i]),
);
const ORDERED_MODULES: StudyModule[] = [...STUDY_MODULES].sort(
  (a, b) => (PATH_INDEX[a.module] ?? 99) - (PATH_INDEX[b.module] ?? 99),
);

// ════════════════════════════════════════════════════════════════════════
// StudyGuidePage — the full 13-module macro trading curriculum.
//
// DESIGN: editorial pepy styling — section headers parsed from the plain-
// text content, rendered as pepy-label dividers. Module cards use stem-
// colored left rules for the "today" module. Progress tracker at the top
// shows which week/module you're on. Navigation buttons let you move
// between modules.
// ════════════════════════════════════════════════════════════════════════

export function StudyGuidePage({ onBack }: { onBack?: () => void }) {
  const today = getTodaysModule();
  const [expanded, setExpanded] = useState<number | null>(today.module);
  const [progress, setProgress] = useState<StudyProgress>(EMPTY_PROGRESS);
  const [progressLoaded, setProgressLoaded] = useState(false);
  const [showDiagnostic, setShowDiagnostic] = useState(false);
  const [showFinal, setShowFinal] = useState(false);
  const [importText, setImportText] = useState("");
  const [importMsg, setImportMsg] = useState<string | null>(null);

  // Load persisted Socratic progress once on mount: localStorage first
  // (instant), then merge with the server copy (newer updatedAt wins;
  // a local-only copy is uploaded — this migrates existing learners).
  // Also honour ?module=N deep links (e.g. Guided page "Learn this").
  useEffect(() => {
    try {
      const modParam = new URLSearchParams(window.location.search).get("module");
      const modNum = modParam != null ? Number(modParam) : NaN;
      if (Number.isInteger(modNum) && modNum >= 0 && modNum < STUDY_MODULES.length) {
        setExpanded(modNum);
      }
    } catch {
      // ignore malformed URL
    }
    let localProgress: StudyProgress | null = null;
    let localSavedAt = 0;
    try {
      const raw = window.localStorage.getItem(STUDY_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as any;
        // New wrapper format {savedAt, progress}; legacy was the bare object.
        if (parsed && typeof parsed === "object" && "progress" in parsed) {
          localProgress = { ...EMPTY_PROGRESS, ...parsed.progress, finalMissed: parsed.progress.finalMissed ?? [] };
          localSavedAt = Number(parsed.savedAt) || 0;
        } else {
          localProgress = { ...EMPTY_PROGRESS, ...(parsed as Partial<StudyProgress>), finalMissed: (parsed as Partial<StudyProgress>).finalMissed ?? [] };
        }
        if (localProgress) setProgress(localProgress);
      }
    } catch {
      // corrupted storage — start fresh
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/quant-macro/study-progress", { cache: "no-store" });
        if (res.ok && !cancelled) {
          const j = (await res.json()) as { progress: StudyProgress | null; updatedAt: string | null };
          const serverMs = j.updatedAt ? new Date(j.updatedAt).getTime() : 0;
          if (j.progress && serverMs >= localSavedAt) {
            setProgress({ ...EMPTY_PROGRESS, ...j.progress, finalMissed: j.progress.finalMissed ?? [] });
          } else if (localProgress) {
            // Migrate local progress to the server (fire-and-forget).
            void fetch("/api/quant-macro/study-progress", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ progress: localProgress }),
            }).catch(() => {});
          }
        }
      } catch {
        // Offline/server down — localStorage copy already applied.
      } finally {
        if (!cancelled) setProgressLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!progressLoaded) return;
    try {
      window.localStorage.setItem(
        STUDY_STORAGE_KEY,
        JSON.stringify({ savedAt: Date.now(), progress }),
      );
    } catch {
      // storage unavailable — progress lasts this session only
    }
    // Debounced server sync (device-independent copy + reminder source).
    const t = setTimeout(() => {
      void fetch("/api/quant-macro/study-progress", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ progress }),
      }).catch(() => {});
    }, 600);
    return () => clearTimeout(t);
  }, [progress, progressLoaded]);

  const lvl = (m: number) => levelOf(progress, m);
  const overall = overallPercent(progress.levels, STUDY_MODULES.length);
  const atLevel3Count = STUDY_MODULES.filter((m) => lvl(m.module) >= 3).length;
  const allAtLevel3 = atLevel3Count === STUDY_MODULES.length;
  const recommended = ORDERED_MODULES.find((m) => lvl(m.module) < 3) ?? today;

  const reviewDueFor = (m: number): boolean => {
    if (lvl(m) < 3) return false;
    const ref = progress.lastReviewAt[m] ?? progress.level3At[m];
    return ref != null && daysSince(ref) >= 7;
  };

  const setLevel = (module: number, level: number) => {
    setProgress((prev) => {
      const nextLevel = Math.min(5, Math.max(0, level));
      const level3At = { ...prev.level3At };
      if (nextLevel >= 3 && !level3At[module]) level3At[module] = new Date().toISOString();
      return { ...prev, levels: { ...prev.levels, [module]: nextLevel }, level3At };
    });
  };

  const markRead = (module: number) => setLevel(module, Math.max(lvl(module), 2));

  const onLearnCorrect = (module: number) => {
    setProgress((prev) => {
      const correct = (prev.correctByModule[module] ?? 0) + 1;
      const cur = levelOf(prev, module);
      const nextLevel = correct >= 2 ? Math.max(cur, 3) : cur;
      const level3At = { ...prev.level3At };
      if (nextLevel >= 3 && !level3At[module]) level3At[module] = new Date().toISOString();
      return {
        ...prev,
        correctByModule: { ...prev.correctByModule, [module]: correct },
        levels: { ...prev.levels, [module]: nextLevel },
        level3At,
      };
    });
  };

  const onReviewPass = (module: number) => {
    setProgress((prev) => ({
      ...prev,
      levels: { ...prev.levels, [module]: Math.min(5, Math.max(levelOf(prev, module), 4)) },
      lastReviewAt: { ...prev.lastReviewAt, [module]: new Date().toISOString() },
    }));
  };

  const onReviewFail = (module: number) => {
    setProgress((prev) => ({
      ...prev,
      levels: { ...prev.levels, [module]: Math.min(levelOf(prev, module), 2) },
      lastReviewAt: { ...prev.lastReviewAt, [module]: new Date().toISOString() },
    }));
  };

  const finishDiagnostic = (corrects: boolean[]) => {
    setProgress((prev) => {
      const levels = { ...prev.levels };
      const level3At = { ...prev.level3At };
      DIAGNOSTIC_QUESTIONS.forEach((dq, i) => {
        if (corrects[i]) {
          const seeded = diagnosticLevelFor(dq.module, true);
          levels[dq.module] = Math.max(levels[dq.module] ?? 0, seeded);
          if (seeded >= 3 && !level3At[dq.module]) level3At[dq.module] = new Date().toISOString();
        }
      });
      return { ...prev, levels, level3At, diagnosticDone: true };
    });
    setShowDiagnostic(false);
    const firstGap = ORDERED_MODULES.find((m) => (progress.levels[m.module] ?? 0) < 3);
    if (firstGap) setExpanded(firstGap.module);
  };

  const finishFinal = (pct: number, missed: number[]) => {
    setProgress((prev) => {
      const passed = pct >= 80;
      const levels = { ...prev.levels };
      if (passed) {
        for (const m of STUDY_MODULES) {
          levels[m.module] = Math.max(levels[m.module] ?? 0, pct >= 90 ? 5 : 4);
        }
      }
      return { ...prev, levels, finalPassed: passed, finalScorePct: pct, finalMissed: missed };
    });
    setShowFinal(false);
  };

  const exportJson = useMemo(
    () => JSON.stringify({ topic: "Macro Trading", savedAt: new Date().toISOString(), ...progress }, null, 2),
    [progress],
  );

  const importState = () => {
    try {
      const parsed = JSON.parse(importText) as Partial<StudyProgress>;
      if (!parsed || typeof parsed.levels !== "object" || parsed.levels === null) {
        setImportMsg("That doesn't look like a saved state block — paste the exported JSON.");
        return;
      }
      const cleanLevels: Record<number, number> = {};
      for (const [k, v] of Object.entries(parsed.levels)) {
        const n = Number(v);
        const key = Number(k);
        if (Number.isFinite(n) && Number.isFinite(key)) {
          cleanLevels[key] = Math.min(5, Math.max(0, Math.round(n)));
        }
      }
      // Copy only known fields with the right shape. A malformed paste must
      // not leave strings where the page expects arrays or objects.
      const numberMap = (raw: unknown): Record<number, number> => {
        const out: Record<number, number> = {};
        if (raw && typeof raw === "object" && !Array.isArray(raw)) {
          for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
            const n = Number(v);
            const key = Number(k);
            if (Number.isFinite(n) && Number.isFinite(key)) out[key] = n;
          }
        }
        return out;
      };
      const stringMap = (raw: unknown): Record<number, string> => {
        const out: Record<number, string> = {};
        if (raw && typeof raw === "object" && !Array.isArray(raw)) {
          for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
            const key = Number(k);
            if (Number.isFinite(key) && typeof v === "string") out[key] = v;
          }
        }
        return out;
      };
      const missed = Array.isArray(parsed.finalMissed)
        ? parsed.finalMissed.filter((x): x is number => typeof x === "number" && Number.isFinite(x))
        : [];
      const score = typeof parsed.finalScorePct === "number" && Number.isFinite(parsed.finalScorePct)
        ? Math.max(0, Math.min(100, parsed.finalScorePct))
        : null;
      setProgress({
        ...EMPTY_PROGRESS,
        levels: cleanLevels,
        correctByModule: numberMap(parsed.correctByModule),
        lastReviewAt: stringMap(parsed.lastReviewAt),
        level3At: stringMap(parsed.level3At),
        diagnosticDone: parsed.diagnosticDone === true,
        finalPassed: parsed.finalPassed === true,
        finalScorePct: score,
        finalMissed: missed,
      });
      setImportMsg("State restored — welcome back.");
    } catch {
      setImportMsg("Couldn't parse that — paste the full exported block.");
    }
  };

  const currentIndex = ORDERED_MODULES.findIndex((m) => m.module === expanded);
  const prevModule = currentIndex > 0 ? ORDERED_MODULES[currentIndex - 1] : null;
  const nextModule = currentIndex < ORDERED_MODULES.length - 1 ? ORDERED_MODULES[currentIndex + 1] : null;

  return (
    <div className="min-h-screen bg-[var(--paper)] px-4 py-6 max-w-4xl mx-auto">
      {/* Back button */}
      {onBack && (
        <button onClick={onBack} className="pepy-btn-ghost mb-4" style={{ height: "2.25rem", fontSize: 10 }}>
          <ArrowLeft size={12} />
          Back to Hub
        </button>
      )}

      {/* Header */}
      <div className="mb-5">
        <div className="flex items-center gap-3 mb-2">
          <BookOpen size={28} className="text-[var(--stem)]" />
          <h1 className="font-serif text-3xl font-semibold text-[var(--ink)] tracking-tight">
            The Macro Trading Study Guide
          </h1>
        </div>
        <p className="text-sm text-[var(--ink-2)] font-serif">
          16 subskills mapped to the 16 modules · levels are earned, not given ·{" "}
          <span className="text-[var(--stem)] font-medium">{overall}% overall</span>
          {" · "}{atLevel3Count} of {STUDY_MODULES.length} at level 3+
        </p>
      </div>

      {/* Four stages before real size (Lodestar rules 16 & 20) */}
      <div className="rounded-lg border border-[var(--rule)] p-4 mb-6" style={{ background: "var(--paper-2)" }}>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <span className="pepy-label">Four stages before real size</span>
          <span className="font-mono text-[10px] text-[var(--ink-2)]">
            one stage at a time · if a stage fails, go back down
          </span>
        </div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2 mb-3">
          {[
            { n: "1", name: "Watch", desc: "Follow releases. Write what you expect before each one. Cheap, and it shows your bias." },
            { n: "2", name: "Journal", desc: "Record the surprise, what was priced, and what price did a day and a week later." },
            { n: "3", name: "Paper trade", desc: "Shows spreads, event gaps and your discipline. It does not show real nerves." },
            { n: "4", name: "Small real size", desc: "Real fills, real costs, real emotions. The only stage that tests all of them." },
          ].map((s) => (
            <div key={s.n} className="border border-[var(--rule)] p-3" style={{ background: "var(--paper)" }}>
              <div className="flex items-center gap-2 mb-1">
                <span className="font-mono text-[10px] text-[var(--ink-2)]">{s.n}</span>
                <span className="font-serif text-sm font-semibold text-[var(--ink)]">{s.name}</span>
              </div>
              <p className="text-[11px] font-serif text-[var(--ink-2)] leading-relaxed">{s.desc}</p>
            </div>
          ))}
        </div>
        <p className="text-[11px] font-serif text-[var(--ink-2)]">
          Every macro edge fades. Set a review date after every major release and every
          central-bank meeting for the currencies in the view. Decide in advance what data ends the view.
        </p>
      </div>

      {/* Socratic skill map */}
      <div className="rounded-lg border border-[var(--rule)] p-4 mb-6" style={{ background: "var(--paper-2)" }}>
        <div className="flex items-center justify-between gap-3 mb-2">
          <span className="pepy-label flex items-center gap-1.5">
            <GraduationCap size={14} /> Socratic skill map
          </span>
          <span className="font-mono text-xs text-[var(--ink-2)]">
            Topic: Macro Trading · overall {"█".repeat(Math.round(overall / 10))}{"░".repeat(10 - Math.round(overall / 10))} {overall}%
          </span>
        </div>
        <div className="grid lg:grid-cols-2 gap-x-8 gap-y-1.5">
          {ORDERED_MODULES.map((m) => {
            const level = lvl(m.module);
            const due = reviewDueFor(m.module);
            const isRecommended = !allAtLevel3 && recommended.module === m.module;
            return (
              <button
                key={m.module}
                onClick={() => setExpanded(m.module)}
                className="flex items-center gap-2 py-0.5 text-left group"
                title={`${LEVEL_LABELS[level]} — open module ${m.module}: ${m.title}`}
              >
                <span className="w-36 shrink-0 truncate text-xs font-serif text-[var(--ink)] group-hover:underline">{m.title}</span>
                <span className="flex gap-0.5 w-20 shrink-0">
                  {[0, 1, 2, 3, 4].map((i) => (
                    <span
                      key={i}
                      className="h-2 flex-1 rounded-sm"
                      style={{ background: i < level ? "var(--stem)" : "var(--rule)", opacity: i < level ? 1 : 0.35 }}
                    />
                  ))}
                </span>
                <span className="font-mono text-[10px] text-[var(--ink-2)] shrink-0">{level}/5</span>
                {isRecommended && (
                  <span className="text-[9px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded-full bg-[var(--copper)]/10 text-[var(--copper)] border border-[var(--copper)]/20 shrink-0">
                    Start here
                  </span>
                )}
                {due && (
                  <span className="text-[9px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded-full bg-amber-500/10 text-amber-600 border border-amber-500/30 shrink-0">
                    Review due
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <p className="text-[11px] text-[var(--ink-2)] font-serif mt-3 leading-relaxed">
          Recommended path: foundations → monetary policy → inflation &amp; labour → bond differentials &amp; implied policy →
          risk sentiment → positioning → cross-asset → putting it all together. Modules are listed in that order below.
        </p>
        <p className="text-[11px] text-[var(--ink-2)] font-serif mt-1 leading-relaxed">
          0 unaware · 1 heard of it · 2 can follow along (read the lesson) · 3 can do with help (pass 2 Socratic checks) ·
          4 can do independently (pass a spaced review after 7+ days) · 5 can teach it (final assessment ≥90%).
          {progress.diagnosticDone ? "" : " New here? Run the 5-question diagnostic placement first — or just open Module 0."}
        </p>
        <div className="flex flex-wrap items-center gap-2 mt-3">
          <button onClick={() => { setShowFinal(false); setShowDiagnostic(true); }} className="pepy-btn-outline" style={{ height: "2rem", fontSize: 11 }}>
            <ClipboardCheck size={12} /> {progress.diagnosticDone ? "Retake diagnostic" : "Start diagnostic placement"}
          </button>
          <button
            onClick={() => { setShowDiagnostic(false); setShowFinal(true); }}
            disabled={!allAtLevel3}
            className="pepy-btn-outline disabled:opacity-40"
            style={{ height: "2rem", fontSize: 11 }}
            title={allAtLevel3 ? "Mixed assessment across all skills + one integrative scenario" : "Unlocks when every skill reaches level 3"}
          >
            <GraduationCap size={12} /> Final assessment
          </button>
          <span className="text-[11px] text-[var(--ink-2)] font-serif">
            {allAtLevel3
              ? progress.finalPassed
                ? `Final assessment passed (${progress.finalScorePct}%) — mastery recorded.`
                : "All skills at level 3+ — the final assessment is unlocked."
              : `Final assessment unlocks at all skills ≥ level 3 (${atLevel3Count}/${STUDY_MODULES.length} there).`}
          </span>
        </div>
        {progress.finalPassed && progress.finalMissed.length > 0 && (
          <p className="text-[11px] text-[var(--ink-2)] font-serif mt-1">
            Weakest areas from your last assessment: {progress.finalMissed.map((mn) => STUDY_MODULES.find((x) => x.module === mn)?.title ?? `Module ${mn}`).join(", ")}.
          </p>
        )}
        <details className="mt-3">
          <summary className="text-[11px] font-mono text-[var(--ink-2)] cursor-pointer hover:text-[var(--ink)]">
            Save / resume state (paste into a new session to continue)
          </summary>
          <textarea readOnly rows={4} value={exportJson} className="w-full mt-2 font-mono text-[10px] p-2 rounded-md border border-[var(--rule)] bg-[var(--paper)]" />
          <textarea
            rows={3}
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            placeholder="Paste a saved state block here to resume…"
            className="w-full mt-2 font-mono text-[10px] p-2 rounded-md border border-[var(--rule)] bg-[var(--paper)]"
          />
          <button onClick={importState} className="pepy-btn-outline mt-1" style={{ height: "1.75rem", fontSize: 11 }}>
            <RotateCcw size={12} /> Resume from pasted state
          </button>
          {importMsg && <span className="text-[11px] text-[var(--ink-2)] ml-2">{importMsg}</span>}
        </details>
      </div>

      {showDiagnostic && (
        <DiagnosticRunner
          onFinish={finishDiagnostic}
          onClose={() => setShowDiagnostic(false)}
        />
      )}
      {showFinal && (
        <FinalAssessmentRunner
          onFinish={finishFinal}
          onClose={() => setShowFinal(false)}
        />
      )}

      {/* Module list */}
      <div className="space-y-3">
        {ORDERED_MODULES.map((m, idx) => {
          const isExpanded = expanded === m.module;
          const isToday = m.module === today.module;
          const level = lvl(m.module);
          const isDone = level >= 2;
          const stage = STAGE_BY_MODULE[m.module] ?? "";
          const showStage =
            idx === 0 || STAGE_BY_MODULE[ORDERED_MODULES[idx - 1].module] !== stage;

          return (
            <Fragment key={m.module}>
            {showStage && (
              <div className="pt-4 pb-1">
                <div className="pepy-label" style={{ fontSize: 11 }}>{stage}</div>
                {stage.startsWith("Step 5") && (
                  <p className="text-[11px] text-[var(--ink-2)] font-serif mt-1 leading-relaxed">
                    Steps 3–4 in brief: bond markets &amp; rate differentials live inside Module 3 (Fisher equation,
                    differentials); forward curves &amp; implied policy live in Module 2 (pricing vs guidance) and the
                    Guided page&apos;s implied-path (SOFR proxy) link — seen in action daily.
                  </p>
                )}
              </div>
            )}
            <div
              className={cn(
                "rounded-lg border overflow-hidden transition-all",
                isExpanded
                  ? "border-[var(--stem)] shadow-sm"
                  : isToday
                  ? "border-[var(--copper)]/40"
                  : "border-[var(--rule)] hover:border-[var(--rule)]/80"
              )}
              style={{
                background: "var(--paper)",
                borderLeft: isToday ? "3px solid var(--copper)" : "3px solid transparent",
              }}
            >
              {/* Module header — clickable to expand/collapse */}
              <button
                onClick={() => setExpanded(isExpanded ? null : m.module)}
                className="w-full flex items-start justify-between p-4 text-left gap-3"
              >
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-1">
                    <span
                      className={cn(
                        "pepy-label",
                        isToday ? "text-[var(--copper)]" : "text-[var(--ink-2)]"
                      )}
                      style={{ fontSize: 10 }}
                    >
                      STEP {idx + 1} · MODULE {m.module}
                    </span>
                    {isToday && (
                      <span className="text-[9px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded-full bg-[var(--copper)]/10 text-[var(--copper)] border border-[var(--copper)]/20">
                        Today
                      </span>
                    )}
                    {isDone && (
                      <span className="flex items-center gap-1">
                        <CheckCircle size={12} className="text-[var(--stem)]" />
                        <span className="text-[9px] font-mono uppercase tracking-wider text-[var(--stem)]">L{level} · {LEVEL_LABELS[level].split("·")[1]?.trim().toLowerCase()}</span>
                      </span>
                    )}
                    {reviewDueFor(m.module) && (
                      <span className="text-[9px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded-full bg-amber-500/10 text-amber-600 border border-amber-500/30">
                        Review due
                      </span>
                    )}
                  </div>
                  <div className="font-serif font-semibold text-[var(--ink)] leading-tight" style={{ fontSize: 18 }}>
                    {m.title}
                  </div>
                  <div className="text-xs text-[var(--ink-2)] mt-1 font-serif">{m.focus}</div>
                </div>
                <ChevronDown
                  size={18}
                  className={cn(
                    "text-[var(--ink-2)] shrink-0 transition-transform mt-1",
                    isExpanded && "rotate-180"
                  )}
                />
              </button>

              {/* Expanded content */}
              {isExpanded && (
                <ModuleContent
                  m={m}
                  level={level}
                  correctCount={progress.correctByModule[m.module] ?? 0}
                  reviewDue={reviewDueFor(m.module)}
                  onMarkRead={() => markRead(m.module)}
                  onLearnCorrect={() => onLearnCorrect(m.module)}
                  onReviewPass={() => onReviewPass(m.module)}
                  onReviewFail={() => onReviewFail(m.module)}
                  prevModule={prevModule}
                  nextModule={nextModule}
                  onNavigate={(mod) => setExpanded(mod)}
                />
              )}
            </div>
            </Fragment>
          );
        })}
      </div>

      {/* Footer */}
      <div className="mt-8 pt-4 border-t border-[var(--rule)]/30 text-center">
        <p className="text-[10px] text-[var(--ink-2)] font-serif italic">
          Source: Macro Trading Study Guide (Z.AI, V1.0), extended in-app. 17-module study plan — one module per week.
        </p>
      </div>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════
// DiagnosticRunner — 5 placement questions, no teaching until done
// ════════════════════════════════════════════════════════════════════════

function DiagnosticRunner({ onFinish, onClose }: { onFinish: (corrects: boolean[]) => void; onClose: () => void }) {
  const [idx, setIdx] = useState(0);
  const answersRef = useRef<boolean[]>([]);
  const current = DIAGNOSTIC_QUESTIONS[idx]!;
  const choose = (i: number) => {
    answersRef.current = [...answersRef.current, i === current.correctIndex];
    if (idx + 1 >= DIAGNOSTIC_QUESTIONS.length) onFinish(answersRef.current);
    else setIdx(idx + 1);
  };
  return (
    <div className="rounded-lg border border-[var(--copper)]/50 p-4 mb-6" style={{ background: "var(--paper-2)" }}>
      <div className="flex items-center justify-between mb-2">
        <span className="pepy-label" style={{ color: "var(--copper)" }}>Diagnostic placement — question {idx + 1} of {DIAGNOSTIC_QUESTIONS.length}</span>
        <button onClick={onClose} className="text-[11px] font-mono text-[var(--ink-2)] hover:text-[var(--ink)]">Close</button>
      </div>
      <p className="font-serif text-[15px] text-[var(--ink)] leading-relaxed mb-3">{current.question}</p>
      <div className="flex flex-col gap-2">
        {current.options.map((opt, i) => (
          <button key={i} onClick={() => choose(i)} className="text-left font-serif text-sm px-3 py-2 rounded-md border border-[var(--rule)] bg-[var(--paper)] hover:border-[var(--copper)] transition-colors">
            {String.fromCharCode(65 + i)}. {opt}
          </button>
        ))}
      </div>
      <p className="text-[11px] text-[var(--ink-2)] font-serif mt-2">Answer honestly — guessing is fine, there is no score penalty. No explanations until the diagnostic finishes; then your skill map is seeded and we pick a start point together (you can override by opening any module).</p>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════
// FinalAssessmentRunner — mixed assessment, no hints during the run
// ════════════════════════════════════════════════════════════════════════

function FinalAssessmentRunner({ onFinish, onClose }: { onFinish: (pct: number, missedModules: number[]) => void; onClose: () => void }) {
  const questions = useMemo(() => buildFinalAssessment(), []);
  const [idx, setIdx] = useState(0);
  const answersRef = useRef<boolean[]>([]);
  const missedRef = useRef<number[]>([]);
  const current = questions[idx]!;
  const choose = (i: number) => {
    const ok = i === current.correctIndex;
    answersRef.current = [...answersRef.current, ok];
    if (!ok && current.module >= 0 && !missedRef.current.includes(current.module)) {
      missedRef.current = [...missedRef.current, current.module];
    }
    if (idx + 1 >= questions.length) {
      const pct = Math.round((answersRef.current.filter(Boolean).length / questions.length) * 100);
      onFinish(pct, missedRef.current);
    } else {
      setIdx(idx + 1);
    }
  };
  return (
    <div className="rounded-lg border border-[var(--stem)]/50 p-4 mb-6" style={{ background: "var(--paper-2)" }}>
      <div className="flex items-center justify-between mb-2">
        <span className="pepy-label" style={{ color: "var(--stem)" }}>Final assessment — question {idx + 1} of {questions.length} (no hints during assessment)</span>
        <button onClick={onClose} className="text-[11px] font-mono text-[var(--ink-2)] hover:text-[var(--ink)]">Close</button>
      </div>
      <div className="h-1.5 rounded-full bg-[var(--rule)]/40 overflow-hidden mb-3">
        <div className="h-full bg-[var(--stem)] transition-all" style={{ width: `${(idx / questions.length) * 100}%` }} />
      </div>
      <p className="font-serif text-[15px] text-[var(--ink)] leading-relaxed mb-3">{current.question}</p>
      <div className="flex flex-col gap-2">
        {current.options.map((opt, i) => (
          <button key={i} onClick={() => choose(i)} className="text-left font-serif text-sm px-3 py-2 rounded-md border border-[var(--rule)] bg-[var(--paper)] hover:border-[var(--stem)] transition-colors">
            {String.fromCharCode(65 + i)}. {opt}
          </button>
        ))}
      </div>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════
// SocraticPanel — one question at a time inside each module.
// Wrong once -> narrower hint. Wrong twice (or "just tell me") -> direct
// explanation, and that attempt does not count. Correct answers count
// toward Level 3 (2 needed); spaced-review passes count toward Level 4.
// ════════════════════════════════════════════════════════════════════════

function SocraticPanel({
  moduleNum,
  level,
  correctCount,
  reviewDue,
  onLearnCorrect,
  onReviewPass,
  onReviewFail,
}: {
  moduleNum: number;
  level: number;
  correctCount: number;
  reviewDue: boolean;
  onLearnCorrect: () => void;
  onReviewPass: () => void;
  onReviewFail: () => void;
}) {
  const questions = MODULE_CHECKS[moduleNum] ?? [];
  const [mode, setMode] = useState<"learn" | "review">(reviewDue ? "review" : "learn");
  const [qIndex, setQIndex] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [attempts, setAttempts] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const countedRef = useRef(false);

  if (questions.length === 0) return null;
  const current = mode === "review" ? questions[correctCount % questions.length]! : questions[qIndex % questions.length]!;
  const isCorrectSelected = selected === current.correctIndex;
  const showExplanation = revealed || isCorrectSelected;

  const choose = (i: number) => {
    if (revealed || isCorrectSelected) return;
    if (i === current.correctIndex) {
      setSelected(i);
      if (!countedRef.current) {
        countedRef.current = true;
        if (mode === "review") onReviewPass();
        else onLearnCorrect();
      }
    } else {
      setSelected(i);
      const nextAttempts = attempts + 1;
      setAttempts(nextAttempts);
      if (nextAttempts >= 2) setRevealed(true);
    }
  };

  const next = () => {
    if (mode === "review" && !countedRef.current) onReviewFail();
    countedRef.current = false;
    setSelected(null);
    setAttempts(0);
    setRevealed(false);
    if (mode === "review") setMode("learn");
    else setQIndex((v) => v + 1);
  };

  return (
    <div className="rounded-lg border border-[var(--chart-2)]/30 bg-[var(--paper-2)]/40 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Brain size={14} className="text-[var(--chart-2)]" />
          <span className="pepy-label" style={{ color: "var(--chart-2)" }}>
            Socratic check — {mode === "review" ? "spaced review" : "learn by questioning"}
          </span>
        </div>
        <span className="text-[10px] font-mono text-[var(--ink-2)]">Level {level}/5 · {LEVEL_LABELS[level]}</span>
      </div>
      <p className="text-[11px] text-[var(--ink-2)] font-serif leading-relaxed">
        {mode === "review"
          ? "This skill is due for spaced review. Pass to reach Level 4 (independent). Miss it twice and the skill drops back to Level 2 to revisit — strict, but that's how levels stay earned."
          : `One question at a time. ${Math.min(correctCount, 2)}/2 correct checks earn Level 3 (can do with help). A miss gets a narrower hint; a second miss gets the explanation and doesn't count.`}
      </p>
      <p className="font-serif text-[15px] text-[var(--ink)] leading-relaxed">{current.question}</p>
      <div className="flex flex-col gap-2">
        {current.options.map((opt, i) => {
          const isSel = selected === i;
          const isCorrectOpt = i === current.correctIndex;
          return (
            <button
              key={i}
              onClick={() => choose(i)}
              className={cn(
                "text-left font-serif text-sm px-3 py-2 rounded-md border transition-colors",
                isCorrectSelected && isSel
                  ? "border-emerald-500/60 bg-emerald-500/10 text-[var(--ink)]"
                  : isSel && !isCorrectOpt
                  ? "border-red-500/50 bg-red-500/10 text-[var(--ink)]"
                  : revealed && isCorrectOpt
                  ? "border-[var(--stem)]/60 text-[var(--ink)]"
                  : "border-[var(--rule)] bg-[var(--paper)] hover:border-[var(--chart-2)]/60 text-[var(--ink-2)]"
              )}
            >
              {String.fromCharCode(65 + i)}. {opt}
            </button>
          );
        })}
      </div>
      {selected != null && !isCorrectSelected && attempts === 1 && !revealed && (
        <div className="text-xs font-serif rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[var(--ink-2)]">
          Not quite — narrower question: {current.hint}
        </div>
      )}
      {showExplanation && (
        <div className="text-xs font-serif rounded-md border border-[var(--stem)]/30 bg-[var(--paper)] px-3 py-2 text-[var(--ink-2)] leading-relaxed">
          <span className="font-medium text-[var(--ink)]">{isCorrectSelected ? "Correct. Why: " : revealed ? "Here's the idea (not counted — re-test it): " : ""}</span>
          {current.explanation}
        </div>
      )}
      <div className="flex items-center gap-2">
        {!revealed && !isCorrectSelected && (
          <button onClick={() => setRevealed(true)} className="pepy-btn-ghost" style={{ height: "1.75rem", fontSize: 11 }}>
            Just tell me
          </button>
        )}
        {(isCorrectSelected || revealed) && (
          <button onClick={next} className="pepy-btn-outline" style={{ height: "1.75rem", fontSize: 11 }}>
            <ArrowRight size={11} /> Next question
          </button>
        )}
      </div>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════
// ModuleContent — the expanded module with parsed sections + self-test + insights
// ════════════════════════════════════════════════════════════════════════

function ModuleContent({
  m,
  level,
  correctCount,
  reviewDue,
  onMarkRead,
  onLearnCorrect,
  onReviewPass,
  onReviewFail,
  prevModule,
  nextModule,
  onNavigate,
}: {
  m: StudyModule;
  level: number;
  correctCount: number;
  reviewDue: boolean;
  onMarkRead: () => void;
  onLearnCorrect: () => void;
  onReviewPass: () => void;
  onReviewFail: () => void;
  prevModule: StudyModule | null;
  nextModule: StudyModule | null;
  onNavigate: (module: number) => void;
}) {
  // Parse the plain-text content into structured sections
  const sections = useMemo(() => parseContentSections(m.content), [m.content]);

  return (
    <div className="px-4 pb-4 space-y-4 border-t border-[var(--rule)]/30">
      {/* Concept chips */}
      <div className="flex flex-wrap gap-1.5 pt-3">
        {m.concepts.map((c, i) => (
          <span
            key={i}
            className="text-[10px] font-mono px-2 py-1 rounded-full border border-[var(--rule)]/60 text-[var(--ink-2)] bg-[var(--paper-2)]/30"
          >
            {c}
          </span>
        ))}
      </div>

      {/* Parsed content sections — rendered with pepy editorial styling */}
      {sections.length > 0 && (
        <div className="briefing-content space-y-4">
          {sections.map((section, i) => (
            <div key={i}>
              {/* Section header — ALL CAPS with em-dash, styled as a divider */}
              {section.header && (
                <h3
                  className="font-serif mt-4 mb-2"
                  style={{
                    fontSize: 18,
                    fontWeight: 700,
                    lineHeight: 1.2,
                    color: "var(--ink)",
                    paddingBottom: "0.4rem",
                    borderBottom: "2px solid var(--stem)",
                  }}
                >
                  {section.header}
                </h3>
              )}

              {/* Sub-heading — e.g. "MAJOR CENTRAL BANKS QUICK REFERENCE:" or "THE SPECTRUM" */}
              {section.subHeading && (
                <div
                  className="mt-3 mb-2 px-3 py-2 rounded-md"
                  style={{
                    background: "var(--paper-2)",
                    borderLeft: "3px solid var(--copper)",
                  }}
                >
                  <span
                    className="font-mono"
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      textTransform: "uppercase",
                      letterSpacing: "0.1em",
                      color: "var(--copper)",
                    }}
                  >
                    {section.subHeading.replace(/:$/, "")}
                  </span>
                </div>
              )}

              {/* Hawkish-Dovish spectrum chart — when subHeading mentions SPECTRUM */}
              {section.subHeading && /SPECTRUM/i.test(section.subHeading) && <HawkishDovishSpectrum />}

              {/* Table — bullet list with "Label — description" pattern */}
              {section.isTable && section.tableRows && section.tableRows.length > 0 && (
                <div
                  className="rounded-lg overflow-hidden"
                  style={{
                    border: "1px solid var(--rule)",
                    background: "var(--paper)",
                  }}
                >
                  {/* Header row */}
                  <div
                    className="flex px-3.5 py-2"
                    style={{
                      background: "var(--paper-2)",
                      borderBottom: "1px solid var(--rule)",
                    }}
                  >
                    <span
                      className="font-mono shrink-0"
                      style={{
                        fontSize: 10,
                        fontWeight: 600,
                        color: "var(--ink-2)",
                        textTransform: "uppercase",
                        letterSpacing: "0.08em",
                        minWidth: "7rem",
                      }}
                    >
                      Bank
                    </span>
                    <span
                      className="font-mono"
                      style={{
                        fontSize: 10,
                        fontWeight: 600,
                        color: "var(--ink-2)",
                        textTransform: "uppercase",
                        letterSpacing: "0.08em",
                        flex: 1,
                      }}
                    >
                      Details
                    </span>
                  </div>
                  {section.tableRows.map((row, ri) => (
                    <div
                      key={ri}
                      className="flex items-start gap-3 px-3.5 py-2.5"
                      style={{
                        borderTop: ri === 0 ? "none" : "1px solid var(--rule)",
                        background: ri % 2 === 0 ? "transparent" : "hsl(var(--muted) / 0.05)",
                      }}
                    >
                      <div
                        className="font-mono shrink-0"
                        style={{
                          fontSize: 12,
                          fontWeight: 600,
                          color: "var(--stem)",
                          minWidth: "7rem",
                          paddingTop: "0.1rem",
                          letterSpacing: "0.02em",
                        }}
                      >
                        {row.label}
                      </div>
                      <div
                        className="font-serif"
                        style={{
                          fontSize: 13.5,
                          lineHeight: 1.55,
                          color: "var(--ink)",
                          flex: 1,
                        }}
                      >
                        {row.text}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Central bank rate comparison chart — when table is about central banks */}
              {section.isTable && section.subHeading && /CENTRAL BANKS/i.test(section.subHeading) && section.tableRows && (
                <CentralBankRateChart rows={section.tableRows} />
              )}

              {/* Body paragraphs — split into readable chunks */}
              {!section.isTable && !section.isRegimeGrid && !section.isBulletList && !section.isNumberedMyths && section.body && splitIntoParagraphs(section.body).map((para, pi) => (
                <p
                  key={pi}
                  className="font-serif mb-3"
                  style={{
                    fontSize: 15,
                    lineHeight: 1.75,
                    color: "var(--ink)",
                    maxWidth: "68ch",
                  }}
                >
                  {para}
                </p>
              ))}

              {/* Regime quadrant chart — 2x2 visual matrix with Growth/Inflation axes */}
              {section.isRegimeGrid && section.regimeBoxes && section.regimeBoxes.length > 0 && (
                <div className="mt-4">
                  {/* Visual 2x2 quadrant */}
                  <RegimeQuadrantChart boxes={section.regimeBoxes} />

                  {/* Cards below the chart */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3">
                    {section.regimeBoxes.map((box, bi) => (
                      <div
                        key={bi}
                        className="rounded-lg p-4"
                        style={{
                          background: "var(--paper-2)",
                          border: "1px solid var(--rule)",
                          borderLeft: "4px solid var(--stem)",
                        }}
                      >
                        <div className="flex items-center gap-2 mb-2">
                          <span
                          className="font-mono font-bold"
                          style={{
                            fontSize: 16,
                            color: "var(--stem)",
                            background: "var(--green-soft, hsl(var(--primary) / 0.1))",
                            width: "2rem",
                            height: "2rem",
                            borderRadius: "6px",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                          }}
                        >
                          {box.n}
                        </span>
                        <h4
                          className="font-serif font-semibold"
                          style={{ fontSize: 15, color: "var(--ink)" }}
                        >
                          {box.title}
                        </h4>
                      </div>
                      <p
                        className="font-serif"
                        style={{ fontSize: 13, lineHeight: 1.6, color: "var(--ink-2)" }}
                      >
                        {box.description}
                      </p>
                    </div>
                  ))}
                </div>
                </div>
              )}

              {/* Bullet list — styled list items with stem-colored markers */}
              {section.isBulletList && section.bulletItems && section.bulletItems.length > 0 && (
                <ul className="space-y-2 mt-3" style={{ listStyle: "none", padding: 0 }}>
                  {section.bulletItems.map((item, ii) => {
                    const m = item.match(/^([^(]+?\([^)]*\)|[^—]+?)\s+—\s+(.+)$/);
                    if (m) {
                      return (
                        <li
                          key={ii}
                          className="flex items-start gap-2.5 py-2 px-3 rounded-md"
                          style={{ background: "var(--paper-2)", border: "1px solid var(--rule)" }}
                        >
                          <span
                            className="shrink-0 rounded-full"
                            style={{ width: 6, height: 6, background: "var(--stem)", marginTop: "0.6rem" }}
                          />
                          <span className="font-serif" style={{ fontSize: 14, lineHeight: 1.65, color: "var(--ink)", maxWidth: "60ch" }}>
                            <strong style={{ fontWeight: 600, color: "var(--ink)" }}>{m[1].trim()}</strong>
                            {" — "}
                            {m[2].trim()}
                          </span>
                        </li>
                      );
                    }
                    return (
                      <li
                        key={ii}
                        className="flex items-start gap-2.5 py-2 px-3 rounded-md"
                        style={{ background: "var(--paper-2)", border: "1px solid var(--rule)" }}
                      >
                        <span
                          className="shrink-0 rounded-full"
                          style={{ width: 6, height: 6, background: "var(--stem)", marginTop: "0.6rem" }}
                        />
                        <span className="font-serif" style={{ fontSize: 14, lineHeight: 1.65, color: "var(--ink)", maxWidth: "60ch" }}>
                          {item}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}

              {/* Numbered myths — styled callout cards with quote + verdict + explanation */}
              {section.isNumberedMyths && section.mythItems && section.mythItems.length > 0 && (
                <div className="space-y-3 mt-3">
                  {section.mythItems.map((myth, mi) => {
                    const isFalse = /False/i.test(myth.verdict);
                    const isHalf = /Half/i.test(myth.verdict);
                    const accentColor = isFalse ? "var(--loss)" : isHalf ? "var(--copper)" : "var(--stem)";
                    return (
                      <div
                        key={mi}
                        className="rounded-lg p-4"
                        style={{
                          background: "var(--paper-2)",
                          border: "1px solid var(--rule)",
                          borderLeft: `4px solid ${accentColor}`,
                        }}
                      >
                        <div className="flex items-start gap-3">
                          <span
                            className="font-mono font-bold shrink-0"
                            style={{
                              fontSize: 16,
                              color: accentColor,
                              minWidth: "2rem",
                              paddingTop: "0.1rem",
                            }}
                          >
                            {myth.n}
                          </span>
                          <div className="flex-1 min-w-0">
                            <p
                              className="font-serif"
                              style={{ fontSize: 15, fontWeight: 600, color: "var(--ink)", marginBottom: "0.5rem" }}
                            >
                              &ldquo;{myth.quote}&rdquo;
                            </p>
                            <span
                              className="font-mono uppercase"
                              style={{
                                fontSize: 10,
                                fontWeight: 700,
                                color: accentColor,
                                padding: "2px 8px",
                                borderRadius: "4px",
                                background: isFalse ? "var(--red-soft, hsl(var(--destructive) / 0.1))" : isHalf ? "hsl(var(--chart-3) / 0.1)" : "var(--green-soft, hsl(var(--primary) / 0.1))",
                                marginRight: "0.5rem",
                              }}
                            >
                              {myth.verdict}
                            </span>
                            <span
                              className="font-serif"
                              style={{ fontSize: 14, lineHeight: 1.65, color: "var(--ink-2)" }}
                            >
                              {myth.explanation}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Case studies — styled callout cards with number, title, body, LESSON */}
              {section.isCaseStudies && section.caseStudies && section.caseStudies.length > 0 && (
                <div className="space-y-3 mt-3">
                  {section.caseStudies.map((cs, ci) => (
                    <div
                      key={ci}
                      className="rounded-lg overflow-hidden"
                      style={{
                        background: "var(--paper-2)",
                        border: "1px solid var(--rule)",
                        borderLeft: "4px solid var(--copper)",
                      }}
                    >
                      {/* Case header */}
                      <div className="flex items-start gap-3 p-4 pb-2">
                        <span
                          className="font-mono font-bold shrink-0"
                          style={{
                            fontSize: 14,
                            color: "var(--copper)",
                            minWidth: "2rem",
                            paddingTop: "0.15rem",
                          }}
                        >
                          ({cs.n})
                        </span>
                        <h4
                          className="font-serif"
                          style={{
                            fontSize: 16,
                            fontWeight: 700,
                            lineHeight: 1.25,
                            color: "var(--ink)",
                            letterSpacing: "-0.005em",
                          }}
                        >
                          {cs.title}
                        </h4>
                      </div>
                      {/* Case body */}
                      {cs.body && (
                        <div className="px-4 pb-3 pl-[3.5rem]">
                          {splitIntoParagraphs(cs.body).map((para, pi) => (
                            <p
                              key={pi}
                              className="font-serif mb-2"
                              style={{
                                fontSize: 14,
                                lineHeight: 1.7,
                                color: "var(--ink)",
                                maxWidth: "64ch",
                              }}
                            >
                              {para}
                            </p>
                          ))}
                        </div>
                      )}
                      {/* LESSON pull-quote */}
                      {cs.lesson && (
                        <div
                          className="mx-4 mb-4 p-3 rounded-md"
                          style={{
                            background: "var(--green-soft, hsl(var(--primary) / 0.08))",
                            borderLeft: "3px solid var(--stem)",
                          }}
                        >
                          <span
                            className="font-mono"
                            style={{
                              fontSize: 9,
                              fontWeight: 700,
                              textTransform: "uppercase",
                              letterSpacing: "0.1em",
                              color: "var(--stem)",
                              display: "block",
                              marginBottom: "0.25rem",
                            }}
                          >
                            Lesson
                          </span>
                          <p
                            className="font-serif italic"
                            style={{
                              fontSize: 14,
                              lineHeight: 1.6,
                              color: "var(--ink)",
                            }}
                          >
                            {cs.lesson}
                          </p>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Socratic check — one question at a time; levels are earned here */}
      <SocraticPanel
        moduleNum={m.module}
        level={level}
        correctCount={correctCount}
        reviewDue={reviewDue}
        onLearnCorrect={onLearnCorrect}
        onReviewPass={onReviewPass}
        onReviewFail={onReviewFail}
      />

      {/* Self-test questions — in a styled callout */}
      {m.selfTest && m.selfTest.length > 0 && (
        <div className="rounded-lg border border-[var(--chart-2)]/30 bg-[var(--paper-2)]/40 p-4 space-y-2">
          <div className="flex items-center gap-1.5">
            <Brain size={14} className="text-[var(--chart-2)]" />
            <span className="pepy-label" style={{ color: "var(--chart-2)" }}>
              Self-test questions
            </span>
          </div>
          <div className="space-y-1.5">
            {m.selfTest.map((q, i) => (
              <div
                key={i}
                className="flex items-start gap-2 text-xs font-serif text-[var(--ink-2)] leading-relaxed"
              >
                <span className="font-mono text-[10px] text-[var(--chart-2)] shrink-0 mt-0.5">{i + 1}.</span>
                <span>{q}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Macrosynergy insights — in a styled callout */}
      {m.macrosynergyInsights && (
        <div className="rounded-lg border border-[var(--chart-3)]/30 bg-[var(--paper-2)]/40 p-4 space-y-2">
          <div className="flex items-center gap-1.5">
            <Lightbulb size={14} className="text-[var(--chart-3)]" />
            <span className="pepy-label" style={{ color: "var(--chart-3)" }}>
              Macrosynergy Insights
            </span>
          </div>
          <p className="text-xs font-serif text-[var(--ink-2)] leading-relaxed">
            {m.macrosynergyInsights}
          </p>
        </div>
      )}

      {/* Level earned by reading + navigation */}
      <div className="flex items-center justify-between pt-2 border-t border-[var(--rule)]/20">
        {level < 2 ? (
          <button
            onClick={onMarkRead}
            className="pepy-btn-outline"
            style={{ height: "2rem", fontSize: 11 }}
            title="Reading the lesson earns Level 2 (can follow along). Levels 3+ are earned in the Socratic check above."
          >
            <CheckCircle size={12} />
            I read the lesson — earn Level 2
          </button>
        ) : (
          <span className="text-[11px] font-mono text-[var(--stem)] flex items-center gap-1.5">
            <CheckCircle size={12} /> Level {level} · {LEVEL_LABELS[level]}
          </span>
        )}

        <div className="flex items-center gap-2">
          {prevModule && (
            <button
              onClick={() => onNavigate(prevModule.module)}
              className="pepy-btn-ghost"
              style={{ height: "2rem", fontSize: 10 }}
              title={`Previous: ${prevModule.title}`}
            >
              <ArrowLeft size={11} />
              Previous
            </button>
          )}
          {nextModule && (
            <button
              onClick={() => onNavigate(nextModule.module)}
              className="pepy-btn-ghost"
              style={{ height: "2rem", fontSize: 10 }}
              title={`Next: ${nextModule.title}`}
            >
              Next
              <ArrowRight size={11} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════
// splitIntoParagraphs — breaks a long text block into readable paragraphs
// the way a book does.
//
// Strategy:
//   1. Split on numbered items like "(1) ..." "(2) ..." — each becomes its own paragraph
//   2. For non-numbered text, split every 2-3 sentences (at ". " boundaries)
//   3. Keep paragraphs short (max ~400 chars) — long paragraphs are hard to read on screen
//
// This is the key difference between "wall of text" and "readable like a book":
//   - Books use short paragraphs (2-4 sentences)
//   - Books break at natural thought boundaries
//   - Books give visual breathing room between paragraphs
// ════════════════════════════════════════════════════════════════════════

function splitIntoParagraphs(text: string): string[] {
  if (!text) return [];

  // Step 1: If the text contains numbered items like "(1)..." "(2)...", split those out
  // The numbered items are embedded in a longer sentence — we need to break them into separate paragraphs.
  const hasNumberedItems = /\(\d+\)/.test(text);

  if (hasNumberedItems) {
    // Split the text: everything before the first "(N)" is the intro paragraph,
    // then each "(N) ... " is its own paragraph (ending at the next "(N)" or end).
    // Note: we can't use split(/(?=\(\d+\))/) because the lookahead (?=) requires
    // es2018+ target, and the Docker tsconfig may target es2017. We use a manual
    // scan instead — find all "(N)" positions and slice between them.
    const parts: string[] = [];
    const re = /\(\d+\)/g;
    let lastIdx = 0;
    let firstMatch: RegExpExecArray | null;
    while ((firstMatch = re.exec(text)) !== null) {
      if (firstMatch.index > lastIdx) {
        parts.push(text.slice(lastIdx, firstMatch.index));
      }
      lastIdx = firstMatch.index;
      re.lastIndex = lastIdx + 1; // advance past the "(" to find the next one
    }
    if (lastIdx < text.length) parts.push(text.slice(lastIdx));

    // Now further split each part into readable paragraphs
    const result: string[] = [];
    for (const part of parts) {
      const trimmed = part.trim();
      if (trimmed) {
        result.push(...splitSentences(trimmed));
      }
    }
    return result;
  }

  // Step 2: No numbered items — just split into 2-3 sentence paragraphs
  return splitSentences(text);
}

function splitSentences(text: string): string[] {
  // Split on ". " but keep the period with the sentence.
  // We split every 2-3 sentences into a paragraph.
  const sentences = text.match(/[^.!?]+[.!?]+\s*/g) || [text];
  const paragraphs: string[] = [];
  let current: string[] = [];

  for (const sentence of sentences) {
    current.push(sentence.trim());
    // Every 2-3 sentences, start a new paragraph
    // Also break if the current paragraph is getting long (>350 chars)
    const currentLen = current.join(" ").length;
    if (current.length >= 3 || currentLen > 350) {
      paragraphs.push(current.join(" "));
      current = [];
    }
  }
  // Don't forget the last paragraph
  if (current.length > 0) {
    paragraphs.push(current.join(" "));
  }

  return paragraphs;
}

function parseContentSections(content?: string): Array<{
  header: string;
  body: string;
  subHeading?: string;
  isTable?: boolean;
  tableRows?: Array<{ label: string; text: string }>;
  isBulletList?: boolean;
  bulletItems?: string[];
  isNumberedMyths?: boolean;
  mythItems?: Array<{ n: string; quote: string; verdict: string; explanation: string }>;
  isRegimeGrid?: boolean;
  regimeBoxes?: Array<{ n: string; title: string; description: string }>;
  isCaseStudies?: boolean;
  caseStudies?: Array<{ n: string; title: string; body: string; lesson: string }>;
}> {
  if (!content) return [];

  const chunks = content.split(/\n\n+/);
  const sections: Array<any> = [];

  for (const chunk of chunks) {
    const trimmed = chunk.trim();
    if (!trimmed) continue;

    const lines = trimmed.split(/\n/);
    const firstLine = lines[0].trim();

    // ── Pattern: Sub-heading + bullet list → table ──
    if (lines.length > 1 && /^[A-Z][A-Z0-9\s,!?+\-/]+:$/.test(firstLine)) {
      const bulletLines = lines.slice(1).map(l => l.trim()).filter(l => l);
      const tableRows: Array<{ label: string; text: string }> = [];
      let isTable = true;
      for (const bl of bulletLines) {
        const cleaned = bl.replace(/^[•·\-]\s*/, "");
        const m = cleaned.match(/^([^(]+?\([^)]*\)|[^—]+?)\s+—\s+(.+)$/);
        if (m) {
          tableRows.push({ label: m[1].trim(), text: m[2].trim() });
        } else {
          isTable = false;
          break;
        }
      }
      if (isTable && tableRows.length > 0) {
        sections.push({ header: "", body: "", subHeading: firstLine, isTable: true, tableRows });
        continue;
      }
      const body = lines.slice(1).join(" ").trim();
      sections.push({ header: "", body, subHeading: firstLine });
      continue;
    }

    // ── Pattern: Worked examples / case studies ──
    // Format: "SUB-HEADING:\n\n(1) Title. Body text. LESSON — lesson text."
    //         "(2) Title. Body text. LESSON — lesson text."
    const caseStudyMatch = trimmed.match(/^([A-Z][A-Z\s,]+?):\s*\n+\(1\)\s+/);
    if (!caseStudyMatch) {
      // Also try: "SUB-HEADING — CONTEXT:\n\n(1) Title..."
      const altMatch = trimmed.match(/^([A-Z][A-Z\s,—]+?)\(1\)\s+/);
      if (altMatch) {
        // Check if there are multiple (N) patterns with LESSON
        const casePattern = /\((\d+)\)\s+([^(]+?)\.\s+([\s\S]+?)(?=LESSON|;|$)/g;
        const cases: Array<{ n: string; title: string; body: string; lesson: string }> = [];
        let cm;
        while ((cm = casePattern.exec(trimmed)) !== null) {
          const n = cm[1];
          const title = cm[2].trim();
          let body = cm[3].trim();
          let lesson = "";
          const lessonIdx = body.indexOf("LESSON — ");
          if (lessonIdx >= 0) {
            lesson = body.slice(lessonIdx + "LESSON — ".length).trim();
            body = body.slice(0, lessonIdx).trim();
          }
          cases.push({ n, title, body, lesson });
        }
        if (cases.length >= 2) {
          const subHeading = trimmed.match(/^([A-Z][A-Z\s,—]+?)\(1\)/)?.[1]?.trim() || "";
          sections.push({ header: "", body: "", subHeading: subHeading.replace(/—\s*$/, "").trim(), isCaseStudies: true, caseStudies: cases });
          continue;
        }
      }
    } else {
      // "SUB-HEADING:\n\n(1) Title..." pattern
      const subHeading = caseStudyMatch[1].trim();
      const casePattern = /\((\d+)\)\s+([^(]+?)\.\s+([\s\S]+?)(?=LESSON|;|$)/g;
      const cases: Array<{ n: string; title: string; body: string; lesson: string }> = [];
      let cm;
      while ((cm = casePattern.exec(trimmed)) !== null) {
        const n = cm[1];
        const title = cm[2].trim();
        let body = cm[3].trim();
        let lesson = "";
        const lessonIdx = body.indexOf("LESSON — ");
        if (lessonIdx >= 0) {
          lesson = body.slice(lessonIdx + "LESSON — ".length).trim();
          body = body.slice(0, lessonIdx).trim();
        }
        cases.push({ n, title, body, lesson });
      }
      if (cases.length >= 2) {
        sections.push({ header: "", body: "", subHeading, isCaseStudies: true, caseStudies: cases });
        continue;
      }
    }

    // ── Pattern: Section header + bullets with "Box N —" → regime grid ──
    const regimeMatch = trimmed.match(/^([A-Z][A-Z\s,]+?)\s+—\s+([\s\S]+?Box\s*1\s+—[\s\S]+)$/);
    if (regimeMatch) {
      const header = regimeMatch[1].trim();
      const bodyText = regimeMatch[2].trim();
      const boxStart = bodyText.indexOf("Box 1");
      if (boxStart >= 0) {
        const intro = bodyText.slice(0, boxStart).trim();
        const boxesText = bodyText.slice(boxStart);
        const boxLines = boxesText.split(/\n/).map(l => l.trim()).filter(l => l);
        const regimeBoxes: Array<{ n: string; title: string; description: string }> = [];
        for (const bl of boxLines) {
          const cleaned = bl.replace(/^[•·\-]\s*/, "");
          const m = cleaned.match(/^Box\s*(\d+)\s+—\s+([^:]+):\s*(.+)$/);
          if (m) {
            regimeBoxes.push({ n: m[1], title: m[2].trim(), description: m[3].trim() });
          }
        }
        if (regimeBoxes.length > 0) {
          sections.push({ header, body: intro, isRegimeGrid: true, regimeBoxes });
          continue;
        }
      }
    }

    // ── Pattern: Section header + body with bullets or myths ──
    const sectionBulletMatch = trimmed.match(/^([A-Z][A-Z\s,]+?)\s+—\s+([\s\S]+)$/);
    if (sectionBulletMatch) {
      const header = sectionBulletMatch[1].trim();
      let bodyText = sectionBulletMatch[2].trim();

      // Check for sub-heading
      const subParts = bodyText.match(/^([A-Z][A-Z\s,]+?)\s+—\s+([\s\S]+)$/);
      if (subParts) {
        bodyText = subParts[2].trim();
        sections.push({ header, body: bodyText, subHeading: subParts[1].trim() });
        continue;
      }

      // Check for bullets
      const bodyLines = bodyText.split(/\n/).map(l => l.trim()).filter(l => l);
      const bulletLines = bodyLines.filter(l => /^[•·\-]\s/.test(l) || /^Box\s*\d+\s+—/.test(l));

      if (bulletLines.length >= 2) {
        const introLines = bodyLines.filter(l => !/^[•·\-]\s/.test(l) && !/^Box\s*\d+\s+—/.test(l));
        const intro = introLines.join(" ").trim();
        const bulletItems = bulletLines.map(l => l.replace(/^[•·\-]\s*/, ""));

        const isRegime = bulletItems.every(l => /^Box\s*\d+\s+—/.test(l));
        if (isRegime) {
          const regimeBoxes = bulletItems.map(l => {
            const m = l.match(/^Box\s*(\d+)\s+—\s+([^:]+):\s*(.+)$/);
            return m ? { n: m[1], title: m[2].trim(), description: m[3].trim() } : null;
          }).filter(Boolean);
          if (regimeBoxes.length > 0) {
            sections.push({ header, body: intro, isRegimeGrid: true, regimeBoxes });
            continue;
          }
        }

        sections.push({ header, body: intro, isBulletList: true, bulletItems });
        continue;
      }

      // Check for myths
      if (/^\d+\.\s+[""']/.test(bodyText)) {
        const mythLines = bodyText.split(/\n/).map(l => l.trim()).filter(l => l);
        const mythItems: Array<{ n: string; quote: string; verdict: string; explanation: string }> = [];
        for (const ml of mythLines) {
          const m = ml.match(/^(\d+)\.\s+[""']([^""']+)[""']\s+(True|False|Half true, half false)\.?\s+(.+)$/);
          if (m) {
            mythItems.push({ n: m[1], quote: m[2], verdict: m[3], explanation: m[4] });
          }
        }
        if (mythItems.length > 0) {
          sections.push({ header, body: "", isNumberedMyths: true, mythItems });
          continue;
        }
      }

      sections.push({ header, body: bodyText });
      continue;
    }

    // ── Pattern: Numbered myths standalone ──
    if (/^\d+\.\s+[""']/.test(firstLine)) {
      const mythLines = lines.map(l => l.trim()).filter(l => l);
      const mythItems: Array<{ n: string; quote: string; verdict: string; explanation: string }> = [];
      for (const ml of mythLines) {
        const m = ml.match(/^(\d+)\.\s+[""']([^""']+)[""']\s+(True|False|Half true, half false)\.?\s+(.+)$/);
        if (m) {
          mythItems.push({ n: m[1], quote: m[2], verdict: m[3], explanation: m[4] });
        }
      }
      if (mythItems.length > 0) {
        sections.push({ header: "", body: "", subHeading: "Three Myths That Prevent Traders From Learning Macro", isNumberedMyths: true, mythItems });
        continue;
      }
    }

    // ── Fallback: plain body text ──
    if (sections.length > 0) {
      sections[sections.length - 1].body += "\n\n" + trimmed;
    } else {
      sections.push({ header: "", body: trimmed });
    }
  }

  return sections;
}

// ════════════════════════════════════════════════════════════════════════
// CHARTS — visual diagrams for key macro concepts
// ════════════════════════════════════════════════════════════════════════

function RegimeQuadrantChart({ boxes }: { boxes: Array<{ n: string; title: string; description: string }> }) {
  // Use raw HSL component variables so we can add alpha — dark-mode aware.
  // --chart-1 = green (stem), --chart-2 = blue, --chart-3 = copper, --chart-4 = magenta
  const chartVars = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)"];

  return (
    <div
      className="rounded-lg p-5"
      style={{ background: "var(--paper)", border: "1px solid var(--rule)" }}
    >
      {/* Y-axis label */}
      <div className="flex items-start gap-3">
        <div
          className="font-mono shrink-0"
          style={{
            fontSize: 9,
            fontWeight: 700,
            color: "var(--ink-2)",
            textTransform: "uppercase",
            letterSpacing: "0.1em",
            writingMode: "vertical-rl",
            transform: "rotate(180deg)",
            paddingTop: "0.5rem",
          }}
        >
          Growth →
        </div>

        {/* Quadrant grid */}
        <div
          className="grid grid-cols-2 gap-1 flex-1"
          style={{ minHeight: "220px" }}
        >
          {boxes.map((box, i) => {
            const cv = chartVars[i % 4];
            return (
              <div
                key={i}
                className="rounded-md p-3 flex flex-col justify-center"
                style={{
                  background: `hsl(${cv} / 0.12)`,
                  border: `2px solid hsl(${cv} / 0.35)`,
                  borderTop: i < 2 ? `2px solid hsl(${cv})` : `2px solid hsl(${cv} / 0.35)`,
                  borderRight: i % 2 === 1 ? `2px solid hsl(${cv})` : `2px solid hsl(${cv} / 0.35)`,
                  borderLeft: i % 2 === 0 ? `2px solid hsl(${cv})` : `2px solid hsl(${cv} / 0.35)`,
                  borderBottom: i >= 2 ? `2px solid hsl(${cv})` : `2px solid hsl(${cv} / 0.35)`,
                }}
              >
                <span
                  className="font-mono font-bold mb-1"
                  style={{ fontSize: 11, color: `hsl(${cv})`, textTransform: "uppercase", letterSpacing: "0.08em" }}
                >
                  Box {box.n}
                </span>
                <span
                  className="font-serif font-semibold mb-1"
                  style={{ fontSize: 13, color: "var(--ink)", lineHeight: 1.2 }}
                >
                  {box.title}
                </span>
                <span
                  className="font-serif"
                  style={{ fontSize: 11, color: "var(--ink-2)", lineHeight: 1.4 }}
                >
                  {box.description}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* X-axis label */}
      <div className="flex justify-end mt-1 pr-2">
        <span
          className="font-mono"
          style={{
            fontSize: 9,
            fontWeight: 700,
            color: "var(--ink-2)",
            textTransform: "uppercase",
            letterSpacing: "0.1em",
          }}
        >
          Inflation →
        </span>
      </div>

      {/* Axis labels under grid */}
      <div className="flex justify-between mt-1 px-8">
        <span className="font-mono" style={{ fontSize: 8, color: "var(--ink-2)" }}>Falling</span>
        <span className="font-mono" style={{ fontSize: 8, color: "var(--ink-2)" }}>Rising</span>
      </div>
    </div>
  );
}

function HawkishDovishSpectrum() {
  // Dovish = blue (--chart-2), Hawkish = red (--destructive)
  // Both adapt to dark mode via CSS variables
  const dovishVar = "var(--chart-2)";
  const hawkishVar = "var(--destructive)";

  return (
    <div className="mt-3 mb-3">
      <div
        className="rounded-lg p-4"
        style={{ background: "var(--paper)", border: "1px solid var(--rule)" }}
      >
        <span
          className="font-mono mb-3 block"
          style={{ fontSize: 9, fontWeight: 700, color: "var(--ink-2)", textTransform: "uppercase", letterSpacing: "0.1em" }}
        >
          The Spectrum
        </span>
        {/* Gradient bar — uses CSS variables so it adapts to dark mode */}
        <div
          className="rounded-full mb-2"
          style={{
            height: 14,
            background: `linear-gradient(90deg, hsl(${dovishVar}), hsl(var(--border)) 50%, hsl(${hawkishVar}))`,
          }}
        />
        {/* Labels */}
        <div className="flex justify-between">
          <span
            className="font-mono font-bold"
            style={{ fontSize: 10, color: `hsl(${dovishVar})`, textTransform: "uppercase", letterSpacing: "0.08em" }}
          >
            ← Dovish · Easing
          </span>
          <span
            className="font-mono font-bold"
            style={{ fontSize: 10, color: `hsl(${hawkishVar})`, textTransform: "uppercase", letterSpacing: "0.08em" }}
          >
            Hawkish · Tightening →
          </span>
        </div>
        {/* Example markers — soft backgrounds that adapt to dark mode */}
        <div className="flex justify-between mt-3 gap-3">
          <div
            className="rounded-md p-2.5 flex-1"
            style={{ background: `hsl(${dovishVar} / 0.1)`, borderLeft: `3px solid hsl(${dovishVar})` }}
          >
            <span className="font-mono" style={{ fontSize: 9, color: `hsl(${dovishVar})`, fontWeight: 700, textTransform: "uppercase" }}>
              Same hike, dovish
            </span>
            <p className="font-serif mt-1" style={{ fontSize: 12, color: "var(--ink)", lineHeight: 1.4 }}>
              <strong>Hike + &ldquo;we are pausing here&rdquo;</strong>
            </p>
            <p className="font-serif" style={{ fontSize: 11, color: "var(--ink-2)", lineHeight: 1.3 }}>
              The hike is priced, the pause is the surprise.
            </p>
          </div>
          <div
            className="rounded-md p-2.5 flex-1"
            style={{ background: `hsl(${hawkishVar} / 0.1)`, borderLeft: `3px solid hsl(${hawkishVar})` }}
          >
            <span className="font-mono" style={{ fontSize: 9, color: `hsl(${hawkishVar})`, fontWeight: 700, textTransform: "uppercase" }}>
              Same hike, hawkish
            </span>
            <p className="font-serif mt-1" style={{ fontSize: 12, color: "var(--ink)", lineHeight: 1.4 }}>
              <strong>Hike + &ldquo;prepared to do more&rdquo;</strong>
            </p>
            <p className="font-serif" style={{ fontSize: 11, color: "var(--ink-2)", lineHeight: 1.3 }}>
              Future path is higher than expected.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

function CentralBankRateChart({ rows }: { rows: Array<{ label: string; text: string }> }) {
  // Extract rates from the table rows — look for patterns like "8 meetings" or rate info
  // We'll extract the meeting count as a proxy for comparison
  const banks = rows.map(r => {
    const nameMatch = r.label.match(/^([A-Za-z]+)/);
    const name = nameMatch ? nameMatch[1] : r.label;
    // Extract meetings per year from text
    const meetingMatch = r.text.match(/(\d+)\s*meetings/);
    const meetings = meetingMatch ? parseInt(meetingMatch[1]) : 0;
    return { name, meetings, label: r.label, text: r.text };
  }).filter(b => b.meetings > 0);

  if (banks.length === 0) return null;

  const maxMeetings = Math.max(...banks.map(b => b.meetings));
  // Use raw HSL component variables — dark-mode aware
  const chartVars = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)", "var(--primary)", "var(--chart-2)", "var(--chart-4)"];

  return (
    <div
      className="rounded-lg p-4 mt-3"
      style={{ background: "var(--paper)", border: "1px solid var(--rule)" }}
    >
      <span
        className="font-mono mb-3 block"
        style={{ fontSize: 9, fontWeight: 700, color: "var(--ink-2)", textTransform: "uppercase", letterSpacing: "0.1em" }}
      >
        Meetings per year — comparison
      </span>
      <div className="space-y-2">
        {banks.map((bank, i) => (
          <div key={i} className="flex items-center gap-2">
            <span
              className="font-mono shrink-0"
              style={{ fontSize: 11, fontWeight: 600, color: "var(--ink)", minWidth: "3.5rem" }}
            >
              {bank.name}
            </span>
            <div className="flex-1 relative" style={{ height: 20 }}>
              <div
                className="rounded-full absolute top-0 left-0 h-full transition-all duration-500"
                style={{
                  width: `${(bank.meetings / maxMeetings) * 100}%`,
                  background: `hsl(${chartVars[i % chartVars.length]})`,
                  opacity: 0.85,
                }}
              />
              <span
                className="font-mono absolute flex items-center"
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  color: "var(--ink)",
                  left: `${(bank.meetings / maxMeetings) * 100 + 1}%`,
                  top: "50%",
                  transform: "translateY(-50%)",
                }}
              >
                {bank.meetings}
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default StudyGuidePage;
