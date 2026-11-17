"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { AppShell } from "@/components/layout/AppShell";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { WorkspaceSkeleton } from "@/components/layout/WorkspaceSkeleton";
import { projectNav } from "@/data/mockData";
import type { ProjectId } from "@/types";

// Code-split each project page so the dev server only compiles the active
// project on first load. Importing all route bundles at once OOM-kills the
// dev server (3.9 GB box) during the initial compile. Each page is
// lazy-loaded with the reusable WorkspaceSkeleton fallback (header bar +
// 4 KPI tiles + chart area + table row shimmer) so the layout doesn't pop
// in abruptly while the chunk compiles.
const PageFallback = <WorkspaceSkeleton />;

const HubPage = dynamic(
  () => import("@/routes/HubPage").then((m) => m.HubPage),
  { ssr: false, loading: () => PageFallback }
);
const QuantForgePage = dynamic(
  () => import("@/routes/QuantForgePage").then((m) => m.QuantForgePage),
  { ssr: false, loading: () => PageFallback }
);
const QuantMindPage = dynamic(
  () => import("@/routes/QuantMindPage").then((m) => m.QuantMindPage),
  { ssr: false, loading: () => PageFallback }
);
const QuantMacroPage = dynamic(
  () => import("@/routes/QuantMacroPage").then((m) => m.QuantMacroPage),
  { ssr: false, loading: () => PageFallback }
);
const EdgeLogPage = dynamic(
  () => import("@/routes/EdgeLogPage").then((m) => m.EdgeLogPage),
  { ssr: false, loading: () => PageFallback }
);
const QuantLoopPage = dynamic(
  () => import("@/routes/quantloop/QuantLoopPage").then((m) => m.QuantLoopPage),
  { ssr: false, loading: () => PageFallback }
);

function renderContent(
  project: ProjectId,
  section: string,
  onNavigate: (p: ProjectId, s?: string) => void
) {
  switch (project) {
    case "hub":
      return <HubPage onNavigate={onNavigate} section={section} />;
    case "quantforge":
      return <QuantForgePage section={section} />;
    case "quantmind":
      return <QuantMindPage section={section} />;
    case "quantmacro":
      return <QuantMacroPage section={section} />;
    case "edgelog":
      return <EdgeLogPage section={section} />;
    case "quantloop":
      return <QuantLoopPage section={section} />;
    default:
      return <HubPage onNavigate={onNavigate} section={section} />;
  }
}

// Valid project ids — used to guard the cross-project navigation event so a
// stray `quant-hub:navigate` with an unknown project doesn't crash the page.
const VALID_PROJECT_IDS: ReadonlySet<string> = new Set(
  projectNav.map((p) => p.id)
);

export default function Home() {
  // EdgeLog is the primary goal of this deployment — land on the journal.
  const [activeProject, setActiveProject] = useState<ProjectId>("edgelog");
  const [activeSection, setActiveSection] = useState<string>("dashboard");

  function handleNavigate(project: ProjectId, section?: string) {
    const proj = projectNav.find((p) => p.id === project);
    setActiveProject(project);
    setActiveSection(section ?? proj?.sections[0]?.id ?? 'overview');
  }

  // ── Cross-project navigation event ───────────────────────────────────────
  //
  // Any component anywhere in the tree can dispatch:
  //
  //   window.dispatchEvent(
  //     new CustomEvent("quant-hub:navigate", {
  //       detail: { project: "quantmind", section: "ideas" }
  //     })
  //   );
  //
  // and the page will switch to that project + section. Used by the
  // SetupCard "Convert to Idea" success toast's "View in Quant Mind → Ideas"
  // link (AiAnalysisPage is in the quantmacro project, but the link needs to
  // jump to the quantmind project).
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail as
        | { project?: string; section?: string }
        | undefined;
      if (!detail || typeof detail.project !== "string") return;
      if (!VALID_PROJECT_IDS.has(detail.project)) return;
      setActiveProject(detail.project as ProjectId);
      const proj = projectNav.find((p) => p.id === detail.project);
      if (!proj) return;
      // Validate the requested section belongs to that project; if not,
      // fall back to the project's first section.
      const sectionExists =
        typeof detail.section === "string" &&
        proj.sections.some((s) => s.id === detail.section);
      setActiveSection(
        sectionExists ? detail.section! : proj.sections[0].id
      );
    };
    window.addEventListener("quant-hub:navigate", handler as EventListener);
    return () =>
      window.removeEventListener(
        "quant-hub:navigate",
        handler as EventListener
      );
  }, []);

  return (
    <AppShell
      activeProject={activeProject}
      activeSection={activeSection}
      onProjectChange={(p) => {
        const proj = projectNav.find((x) => x.id === p);
        setActiveProject(p);
        setActiveSection(proj?.sections[0]?.id ?? 'overview');
      }}
      onSectionChange={setActiveSection}
    >
      <ErrorBoundary key={`${activeProject}-${activeSection}`}>
        <div key={`${activeProject}-${activeSection}-inner`} className="animate-fade-in">
          {renderContent(activeProject, activeSection, handleNavigate)}
        </div>
      </ErrorBoundary>
    </AppShell>
  );
}
