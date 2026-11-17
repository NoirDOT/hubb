"use client";

import {
  ArrowUpRight, ArrowRight,
  Home, Flame, Brain, Globe, NotebookPen, RefreshCw,
  LayoutDashboard, Database, Clock, Bell, Inbox,
  Sparkles, BookOpen, ArrowLeftRight, BarChart3, Grid3X3, Dna, Trophy,
  Target, Radio, Bot, Rss, Lightbulb, FileText, Network,
  Activity, Gauge, Newspaper, Calendar, Building2, TrendingUp, Layers,
  BarChart2, ScrollText, Atom, Shield, Play, Upload,
} from "lucide-react";
import { projectNav } from "@/data/mockData";
import type { ProjectId } from "@/types";
import { cn } from "@/lib/utils";

// ════════════════════════════════════════════════════════════════════════
// WorkspacePlaceholder — elegant landing for the non-Hub workspaces.
// Shows the workspace identity, tagline, section grid, and a tasteful
// "coming soon" note.
// ════════════════════════════════════════════════════════════════════════

const ICONS: Record<string, React.ComponentType<{ size?: number; className?: string }>> = {
  Home, Flame, Brain, Globe, NotebookPen, RefreshCw,
  LayoutDashboard, Database, Clock, Bell, Inbox,
  Sparkles, BookOpen, ArrowLeftRight, BarChart3, Grid3X3, Dna, Trophy,
  Target, Radio, Bot, Rss, Lightbulb, FileText, Network,
  Activity, Gauge, Newspaper, Calendar, Building2, TrendingUp, Layers,
  BarChart2, ScrollText, Atom, Shield, Play, Upload,
};

interface Props {
  projectId: ProjectId;
  onNavigate: (p: ProjectId, s?: string) => void;
}

export function WorkspacePlaceholder({ projectId, onNavigate }: Props) {
  const project = projectNav.find((p) => p.id === projectId);
  if (!project) return null;

  // Group sections by their `group` (if any).
  const grouped: Array<{ group?: string; sections: typeof project.sections }> = [];
  for (const s of project.sections) {
    const last = grouped[grouped.length - 1];
    if (last && last.group === s.group) {
      last.sections.push(s);
    } else {
      grouped.push({ group: s.group, sections: [s] });
    }
  }

  return (
    <div className="min-h-full bg-[var(--paper)] flex flex-col">
      {/* Hero */}
      <div className="border-b border-[var(--rule)] bg-[var(--paper)]">
        <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-14">
          <div className="flex items-center gap-3 mb-4">
            <span
              className="flex items-center justify-center w-11 h-11 rounded-lg border-2"
              style={{ color: project.color, borderColor: project.color }}
            >
              {(() => {
                const Icon = ICONS[project.icon] ?? LayoutDashboard;
                return <Icon size={22} />;
              })()}
            </span>
            <div>
              <div className="pepy-label" style={{ color: project.color, opacity: 0.9 }}>
                Workspace
              </div>
              <h1 className="pepy-heading-lg">{project.label}</h1>
            </div>
          </div>
          <p className="pepy-subtitle max-w-2xl">{project.tagline}</p>

          {/* back to hub */}
          <div className="mt-6 flex items-center gap-2 flex-wrap">
            <button
              onClick={() => onNavigate("hub")}
              className="pepy-btn-ghost"
              style={{ height: "2.25rem", fontSize: 10 }}
            >
              <ArrowRight size={11} className="rotate-180" /> Back to Hub
            </button>
            <button
              onClick={() => onNavigate("quantmacro", "ai-briefing")}
              className="pepy-btn-outline"
              style={{ height: "2.25rem", fontSize: 10 }}
            >
              View today's AI brief <ArrowUpRight size={11} />
            </button>
          </div>
        </div>
      </div>

      {/* Sections grid */}
      <div className="max-w-[1400px] mx-auto w-full px-4 sm:px-6 lg:px-8 py-8 flex-1">
        <div className="space-y-8">
          {grouped.map((g, gi) => (
            <section key={gi}>
              {g.group && (
                <div className="mb-3">
                  <span className="pepy-label" style={{ letterSpacing: "0.14em" }}>
                    {g.group}
                  </span>
                  <div className="h-px bg-[var(--rule)] mt-1.5" />
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {g.sections.map((s) => {
                  const Icon = ICONS[s.icon] ?? LayoutDashboard;
                  return (
                    <button
                      key={s.id}
                      onClick={() => onNavigate(project.id, s.id)}
                      className="text-left rounded-lg border border-[var(--rule)] bg-[var(--paper)] p-4 lift-on-hover group hover:border-[var(--stem)]/50"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className="w-9 h-9 rounded-md border border-[var(--rule)] bg-[var(--paper-2)] flex items-center justify-center shrink-0"
                            style={{ color: project.color }}
                          >
                            <Icon size={16} />
                          </span>
                          <div className="min-w-0">
                            <h3 className="text-sm font-semibold text-foreground font-serif leading-tight truncate">
                              {s.label}
                            </h3>
                            <p className="text-[10px] text-muted-foreground font-mono mt-0.5">
                              {project.shortLabel} / {s.id}
                            </p>
                          </div>
                        </div>
                        <ArrowUpRight
                          size={14}
                          className="text-muted-foreground/40 group-hover:text-[var(--stem)] transition-colors shrink-0"
                        />
                      </div>
                      <div className="mt-3 flex items-center gap-1.5">
                        <span
                          className={cn("pepy-tag")}
                          style={{ fontSize: 8, padding: "0.1rem 0.4rem", opacity: 0.7 }}
                        >
                          preview
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>

        {/* coming-soon note */}
        <div className="mt-10 rounded-lg border border-dashed border-[var(--rule)] bg-[var(--paper-2)]/50 p-6 text-center">
          <p className="pepy-subtitle mb-1">This workspace is part of the Quant Hub rebuild.</p>
          <p className="text-sm text-[var(--ink-2)] font-serif">
            The full {project.label} experience — {project.sections.length} modules — is scaffolded and
            navigable. Section-level views land in the next release. The Hub dashboard (the live market
            intelligence terminal) is fully operational today.
          </p>
          <button
            onClick={() => onNavigate("hub")}
            className="pepy-btn-primary mt-5"
            style={{ height: "2.25rem", fontSize: 10 }}
          >
            Return to Hub <ArrowRight size={11} />
          </button>
        </div>
      </div>
    </div>
  );
}

export default WorkspacePlaceholder;
