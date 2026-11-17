"use client";
import { useState } from "react";
import { STUDY_MODULES, STUDY_DATA_SOURCES, getTodaysModule } from "@/data/macro-study-guide";
import { BookOpen, ChevronDown, ChevronUp, ExternalLink, Calendar, ArrowRight } from "lucide-react";
import type { ProjectId } from "@/types";

interface Props {
  onNavigate?: (p: ProjectId, s?: string) => void;
}

export function MacroInsightsStudyGuide({ onNavigate }: Props) {
  const [showAll, setShowAll] = useState(false);
  const [showSources, setShowSources] = useState(false);
  const today = getTodaysModule();
  return (
    <div className="rounded-lg border border-[var(--rule)] bg-[var(--paper)] p-3.5 space-y-3">
      <div className="flex justify-between items-baseline gap-2">
        <div className="flex items-center gap-2"><BookOpen size={14} className="text-[var(--stem)]" /><span className="pepy-label">Macro Insights</span></div>
        <span className="pepy-label" style={{ opacity: 0.6, fontSize: 9 }}>STUDY GUIDE · 13 WEEKS</span>
      </div>
      {/* FIX: dark-mode-aware token instead of hardcoded hsl(152_55%_95%) that stayed white in dark mode */}
      <div className="border border-[var(--stem)] rounded-lg p-3 bg-[var(--paper-2)]">
        <div className="flex items-baseline gap-2 mb-1.5"><Calendar size={11} className="text-[var(--stem)]" /><span className="pepy-label" style={{ color: "var(--stem)", fontSize: 10 }}>STUDY TODAY · WEEK {today.week}</span></div>
        <div className="font-serif text-[18px] text-[var(--ink)] mb-1" style={{ fontWeight: 500 }}>Module {today.module} · {today.title}</div>
        <p className="text-[12px] text-[var(--ink-2)] font-serif leading-relaxed mb-2">{today.focus}</p>
        <div className="flex flex-wrap gap-1.5">{today.concepts.map((c, i) => (<span key={i} className="text-[10px] font-mono px-2 py-0.5 rounded-full border border-[var(--rule)] text-[var(--ink-2)]" style={{ background: "var(--paper)" }}>{c}</span>))}</div>
      </div>
      {/* Link to full StudyGuidePage (13 modules as expandable accordions with content + self-test) */}
      {onNavigate && (
        <button
          onClick={() => onNavigate("hub", "study-guide")}
          className="pepy-btn-ghost w-full"
          style={{ height: "2rem", fontSize: 10, padding: "0 0.75rem" }}
        >
          <BookOpen size={11} />
          Open full study guide
          <ArrowRight size={11} className="ml-auto" />
        </button>
      )}
      <button onClick={() => setShowAll(!showAll)} className="flex items-center justify-between w-full text-[11px] text-[var(--ink-2)] hover:text-[var(--ink)]"><span className="pepy-label" style={{ textTransform: "none", letterSpacing: "0.04em" }}>Full curriculum · 13 modules</span>{showAll ? <ChevronUp size={12} /> : <ChevronDown size={12} />}</button>
      {showAll && (<div className="space-y-1.5">{STUDY_MODULES.map((m) => (<div key={m.module} className={`text-[11px] flex items-baseline gap-2 py-1 ${m.module === today.module ? "text-[var(--stem)] font-medium" : "text-[var(--ink-2)]"}`}><span className="font-mono text-[10px] opacity-60 shrink-0">W{m.week}</span><span className="font-mono text-[10px] opacity-60 shrink-0">M{m.module}</span><span className="font-serif">{m.title}</span><span className="opacity-50 text-[10px]">· {m.concepts[0]}</span></div>))}</div>)}
      <button onClick={() => setShowSources(!showSources)} className="flex items-center justify-between w-full text-[11px] text-[var(--ink-2)] hover:text-[var(--ink)]"><span className="pepy-label" style={{ textTransform: "none", letterSpacing: "0.04em" }}>Data sources · {STUDY_DATA_SOURCES.length} free tools</span>{showSources ? <ChevronUp size={12} /> : <ChevronDown size={12} />}</button>
      {showSources && (<div className="space-y-1">{STUDY_DATA_SOURCES.map((s) => (<div key={s.name} className="flex items-baseline gap-2 text-[11px] py-0.5"><a href={s.url} target="_blank" rel="noopener noreferrer" className="font-mono text-[var(--stem)] hover:underline shrink-0 inline-flex items-center gap-1">{s.name}<ExternalLink size={9} className="opacity-60" /></a><span className="text-[var(--ink-2)] text-[10px]">{s.desc}</span></div>))}</div>)}
      <p className="text-[10px] text-[var(--ink-2)] font-serif pt-2 border-t border-[var(--rule)]">Source: Macro Trading Study Guide (Z.AI, V1.0). 13-week study plan — one module per week.</p>
    </div>
  );
}
export default MacroInsightsStudyGuide;
