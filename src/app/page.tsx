"use client";

import { useEffect, useRef, useState } from "react";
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

const QuantMacroPage = dynamic(
  () => import("@/routes/QuantMacroPage").then((m) => m.QuantMacroPage),
  { ssr: false, loading: () => PageFallback }
);
const EdgeLogPage = dynamic(
  () => import("@/routes/EdgeLogPage").then((m) => m.EdgeLogPage),
  { ssr: false, loading: () => PageFallback }
);

function renderContent(
  project: ProjectId,
  section: string,
  onNavigate: (p: ProjectId, s?: string) => void
) {
  switch (project) {
    case "quantmacro":
      return <QuantMacroPage section={section} />;
    case "edgelog":
      return <EdgeLogPage section={section} />;
    default:
      return <EdgeLogPage section={section} />;
  }
}

// Valid project ids — used to guard the cross-project navigation event so a
// stray `quant-hub:navigate` with an unknown project doesn't crash the page.
const VALID_PROJECT_IDS: ReadonlySet<string> = new Set(
  projectNav.map((p) => p.id)
);

// ── Remember the current tab ───────────────────────────────────────────────
// The saved tab lives in the URL (?project=&section=) and in localStorage.
// The URL wins on load (a shared/bookmarked link opens the right tab);
// localStorage is the fallback for a plain refresh. Both are guarded
// against projectNav so a stale or edited value falls back safely.
const NAV_STORAGE_KEY = "quant-hub-nav";

interface SavedNav { project: ProjectId; section: string }

function validNav(project: unknown, section: unknown): SavedNav | null {
  if (typeof project !== "string" || !VALID_PROJECT_IDS.has(project)) return null;
  const proj = projectNav.find((p) => p.id === project);
  if (!proj) return null;
  const sec =
    typeof section === "string" && proj.sections.some((s) => s.id === section)
      ? section
      : proj.sections[0].id;
  return { project: project as ProjectId, section: sec };
}

function readUrlNav(): SavedNav | null {
  try {
    const url = new URL(window.location.href);
    return validNav(url.searchParams.get("project"), url.searchParams.get("section"));
  } catch {
    return null;
  }
}

function readStoredNav(): SavedNav | null {
  try {
    const raw = localStorage.getItem(NAV_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { project?: unknown; section?: unknown };
    return validNav(parsed.project, parsed.section);
  } catch {
    return null;
  }
}

export default function Home() {
  // Initial state MUST be identical on server and client, or React throws
  // a hydration mismatch (it previously read window.location in the
  // useState initializer — server got defaults, client got the URL tab).
  // EdgeLog is the primary goal of this deployment — land on the journal.
  const [activeProject, setActiveProject] = useState<ProjectId>("edgelog");
  // Land on Process Journal — the start of the journal workflow.
  const [activeSection, setActiveSection] = useState<string>("daily-routine");

  // Restore the saved tab (URL params win, then localStorage) after mount,
  // so a refresh lands back on the same tab.
  useEffect(() => {
    const saved = readUrlNav() ?? readStoredNav();
    if (saved) {
      setActiveProject(saved.project);
      setActiveSection(saved.section);
    }
  }, []);

  // Save the current tab on every change (URL + localStorage), so the next
  // refresh restores it. Skips the first run, so the restored initial tab
  // is never overwritten before the effect has read it.
  const navMountedRef = useRef(false);
  useEffect(() => {
    if (!navMountedRef.current) {
      navMountedRef.current = true;
      return;
    }
    try {
      localStorage.setItem(
        NAV_STORAGE_KEY,
        JSON.stringify({ project: activeProject, section: activeSection })
      );
      const url = new URL(window.location.href);
      url.searchParams.set("project", activeProject);
      url.searchParams.set("section", activeSection);
      window.history.replaceState({}, "", url.toString());
    } catch {
      // Storage/URL unavailable (private mode) — staying on this tab still works.
    }
  }, [activeProject, activeSection]);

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
