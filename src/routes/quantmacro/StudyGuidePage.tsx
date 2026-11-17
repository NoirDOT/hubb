"use client";

import { STUDY_MODULES, getTodaysModule, type StudyModule } from "@/data/macro-study-guide";
import { ChevronDown, BookOpen, ArrowLeft, ArrowRight, Brain, Lightbulb, ExternalLink, CheckCircle } from "lucide-react";
import { useState, useMemo } from "react";
import { cn } from "@/lib/utils";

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
  const [completed, setCompleted] = useState<Set<number>>(new Set());

  const toggleComplete = (module: number) => {
    setCompleted((prev) => {
      const next = new Set(prev);
      if (next.has(module)) next.delete(module);
      else next.add(module);
      return next;
    });
  };

  const currentIndex = STUDY_MODULES.findIndex((m) => m.module === expanded);
  const prevModule = currentIndex > 0 ? STUDY_MODULES[currentIndex - 1] : null;
  const nextModule = currentIndex < STUDY_MODULES.length - 1 ? STUDY_MODULES[currentIndex + 1] : null;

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
      <div className="mb-6">
        <div className="flex items-center gap-3 mb-2">
          <BookOpen size={28} className="text-[var(--stem)]" />
          <h1 className="font-serif text-3xl font-semibold text-[var(--ink)] tracking-tight">
            The Macro Trading Study Guide
          </h1>
        </div>
        <p className="text-sm text-[var(--ink-2)] font-serif">
          13 modules · one per week · 4–6 hours each ·{" "}
          <span className="text-[var(--stem)] font-medium">{completed.size} of {STUDY_MODULES.length} completed</span>
        </p>
      </div>

      {/* Progress bar */}
      <div className="mb-6">
        <div className="h-2 rounded-full bg-[var(--rule)]/30 overflow-hidden">
          <div
            className="h-full bg-[var(--stem)] transition-all duration-500 rounded-full"
            style={{ width: `${(completed.size / STUDY_MODULES.length) * 100}%` }}
          />
        </div>
        <div className="flex justify-between mt-1.5">
          {STUDY_MODULES.map((m) => (
            <button
              key={m.module}
              onClick={() => setExpanded(m.module)}
              className={cn(
                "w-2 h-2 rounded-full transition-all",
                completed.has(m.module)
                  ? "bg-[var(--stem)]"
                  : m.module === today.module
                  ? "bg-[var(--copper)] ring-2 ring-[var(--copper)]/30"
                  : "bg-[var(--rule)] hover:bg-[var(--ink-2)]"
              )}
              title={`Week ${m.week} · Module ${m.module}: ${m.title}`}
            />
          ))}
        </div>
      </div>

      {/* Module list */}
      <div className="space-y-3">
        {STUDY_MODULES.map((m) => {
          const isExpanded = expanded === m.module;
          const isToday = m.module === today.module;
          const isDone = completed.has(m.module);

          return (
            <div
              key={m.module}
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
                      WEEK {m.week} · MODULE {m.module}
                    </span>
                    {isToday && (
                      <span className="text-[9px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded-full bg-[var(--copper)]/10 text-[var(--copper)] border border-[var(--copper)]/20">
                        Today
                      </span>
                    )}
                    {isDone && (
                      <CheckCircle size={12} className="text-[var(--stem)]" />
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
                  isDone={isDone}
                  onToggleComplete={() => toggleComplete(m.module)}
                  prevModule={prevModule}
                  nextModule={nextModule}
                  onNavigate={(mod) => setExpanded(mod)}
                />
              )}
            </div>
          );
        })}
      </div>

      {/* Footer */}
      <div className="mt-8 pt-4 border-t border-[var(--rule)]/30 text-center">
        <p className="text-[10px] text-[var(--ink-2)] font-serif italic">
          Source: Macro Trading Study Guide (Z.AI, V1.0). 13-week study plan — one module per week.
        </p>
      </div>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════
// ModuleContent — the expanded module with parsed sections + self-test + insights
// ════════════════════════════════════════════════════════════════════════

function ModuleContent({
  m,
  isDone,
  onToggleComplete,
  prevModule,
  nextModule,
  onNavigate,
}: {
  m: StudyModule;
  isDone: boolean;
  onToggleComplete: () => void;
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

      {/* Mark as complete + navigation */}
      <div className="flex items-center justify-between pt-2 border-t border-[var(--rule)]/20">
        <button
          onClick={onToggleComplete}
          className={cn(
            "pepy-btn-outline",
            isDone && "border-[var(--stem)] text-[var(--stem)]"
          )}
          style={{ height: "2rem", fontSize: 11 }}
        >
          <CheckCircle size={12} />
          {isDone ? "Completed" : "Mark as complete"}
        </button>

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
