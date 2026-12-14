"use client";

import { useEffect, useRef, useState } from "react";
import {
  Home,
  Flame,
  Brain,
  Globe,
  NotebookPen,
  LayoutDashboard,
  Wrench,
  Bot,
  FlaskConical,
  Library,
  ScanLine,
  FolderOpen,
  Rss,
  BookOpen,
  Lightbulb,
  BarChart3,
  TrendingUp,
  Activity,
  DollarSign,
  Calendar,
  Eye,
  ArrowLeftRight,
  BarChart2,
  ScrollText,
  Gauge,
  Newspaper,
  Database,
  Building2,
  Target,
  Layers,
  Sparkles,
  Play,
  Upload,
  FileText,
  Globe2,
  Atom,
  Search,
  // ── QuantForge (QSB) section icons ──
  Grid3X3,
  Shield,
  ShieldAlert,
  PieChart,
  Waves,
  Bell,
  Briefcase,
  Trophy,
  Radio,
  GitBranch,
  Dna,
  Bitcoin,
  FileDown,
  Crosshair,
  ShieldCheck,
  // ── Quant Mind scheduler icon ──
  Clock,
  // ── Quant Macro A/B variants icon ──
  Columns,
  // ── Hypothesis Graph icon ──
  Network,
  // ── OpenAlice icons ──
  Inbox,
  Columns3,
  // ── Quant Loop icon ──
  RefreshCw,
  // ── Year-Round v2 icon ──
  CalendarRange,
  // ── EdgeLog process-journal + notification icons ──
  PenLine,
  Sunrise,
  GitCompare,
  ClipboardList,
  Menu,
  X,
  ChevronRight,
  Lock,
  LogOut,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { ThemeToggle } from "./ThemeToggle";
import { TickerTape } from "./TickerTape";
import { GlobalSearchBar } from "./GlobalSearchBar";
import { NotificationBell } from "@/components/notifications/NotificationBell";
import { projectNav } from "@/data/mockData";
import type { ProjectId } from "@/types";
import { useAuth } from "@/hooks/useAuth";
import { useKeyboardShortcuts } from "@/hooks/use-keyboard-shortcuts";
import { LoginDialog } from "@/components/auth/LoginDialog";
import { Button } from "@/components/ui/button";

const ICON_MAP: Record<string, React.ComponentType<{ size?: number; className?: string }>> = {
  Home,
  Flame,
  Brain,
  Globe,
  NotebookPen,
  LayoutDashboard,
  Wrench,
  Bot,
  FlaskConical,
  Library,
  ScanLine,
  FolderOpen,
  Rss,
  BookOpen,
  Lightbulb,
  BarChart3,
  TrendingUp,
  Activity,
  DollarSign,
  Calendar,
  Eye,
  ArrowLeftRight,
  BarChart2,
  ScrollText,
  Gauge,
  Newspaper,
  Database,
  Building2,
  Target,
  Layers,
  Sparkles,
  Play,
  Upload,
  FileText,
  Globe2,
  // ── QuantForge (QSB) section icons ──
  Grid3X3,
  Shield,
  ShieldAlert,
  PieChart,
  Waves,
  Bell,
  Briefcase,
  Trophy,
  Radio,
  GitBranch,
  Dna,
  Bitcoin,
  FileDown,
  Crosshair,
  ShieldCheck,
  // ── Quant Mind scheduler icon ──
  Clock,
  // ── Quant Macro A/B variants icon ──
  Columns,
  // ── Hypothesis Graph icon ──
  Network,
  // ── OpenAlice icons ──
  Inbox,
  Columns3,
  // ── Quant Loop icon ──
  RefreshCw,
  Atom,
  Search,
  // ── Year-Round v2 icon ──
  CalendarRange,
  // ── EdgeLog process-journal icon ──
  PenLine,
  Sunrise,
  GitCompare,
  ClipboardList,
};

function getIcon(name: string, size = 16) {
  const Icon = ICON_MAP[name];
  if (!Icon) return null;
  return <Icon size={size} />;
}

interface AppShellProps {
  activeProject: ProjectId;
  activeSection: string;
  onProjectChange: (p: ProjectId) => void;
  onSectionChange: (s: string) => void;
  children: React.ReactNode;
}

export function AppShell({
  activeProject,
  activeSection,
  onProjectChange,
  onSectionChange,
  children,
}: AppShellProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const searchRef = useRef<{ focus: () => void } | null>(null);

  // ── Global keyboard shortcuts ────────────────────────────────────────────
  // Cmd/Ctrl+K focuses the global search bar (searchRef.current.focus()).
  // 1–6 switches workspaces. R refreshes (handled by the active workspace).
  // / focuses the first search input on the current page.
  useKeyboardShortcuts({
    projectIds: projectNav.map((p) => p.id),
    onSearchFocus: () => searchRef.current?.focus(),
  });
  // Initial state computed from the URL so we don't have to setState inside
  // an effect (which the react-hooks/set-state-in-effect rule flags).
  // On the server this is always false; on the client the lazy initializer
  // runs once on mount and reads `?login=1` if present.
  const [loginOpen, setLoginOpen] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    try {
      const url = new URL(window.location.href);
      return url.searchParams.get("login") === "1";
    } catch {
      return false;
    }
  });
  const { isEnabled, user, openLogin, signOut } = useAuth();

  // Listen for openLogin() events dispatched from anywhere in the tree.
  useEffect(() => {
    const handler = () => setLoginOpen(true);
    window.addEventListener("quant-hub:open-login", handler);
    return () => window.removeEventListener("quant-hub:open-login", handler);
  }, []);

  // Socratic spaced-review due count (Study Guide progress in localStorage).
  // Read once on mount — the badge is a nudge, not a live subscription.
  const [reviewDueCount, setReviewDueCount] = useState(0);
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem("quant-hub-study-socratic-v1");
      if (!raw) return;
      const parsed = JSON.parse(raw) as {
        levels?: Record<string, number>;
        lastReviewAt?: Record<string, string>;
        level3At?: Record<string, string>;
      };
      let due = 0;
      for (const [mod, lvl] of Object.entries(parsed.levels ?? {})) {
        if (Number(lvl) < 3) continue;
        const ref = parsed.lastReviewAt?.[mod] ?? parsed.level3At?.[mod];
        if (ref && Date.now() - new Date(ref).getTime() >= 7 * 86400000) due++;
      }
      setReviewDueCount(due);
    } catch {
      // storage unavailable/corrupt — no badge
    }
  }, []);

  // Consume the ?login=1 param (if any) from the URL after the initial
  // render — the dialog is already open thanks to the lazy initializer
  // above, this just keeps the address bar tidy. No setState here.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (url.searchParams.get("login") === "1") {
      url.searchParams.delete("login");
      window.history.replaceState({}, "", url.toString());
    }
  }, []);

  const currentProject = projectNav.find((p) => p.id === activeProject);
  if (!currentProject) return null;

  function handleProjectClick(id: ProjectId) {
    const proj = projectNav.find((p) => p.id === id);
    if (!proj) return;
    onProjectChange(id);
    onSectionChange(proj.sections[0].id);
    setSidebarOpen(false);
  }

  function handleSignOut() {
    signOut();
    // Reload so the session cookie clears from any server-rendered tree.
    window.location.reload();
  }

  return (
    <div className="h-dvh bg-background flex flex-col overflow-hidden">
      {/* ── Top Bar ── */}
      <header className="h-12 border-b border-border flex items-center px-4 gap-4 shrink-0 z-40 bg-background">
        {/* Mobile menu */}
        <button
          className="md:hidden text-muted-foreground hover:text-foreground"
          onClick={() => setSidebarOpen(!sidebarOpen)}
          aria-label="Toggle menu"
        >
          {sidebarOpen ? <X size={18} /> : <Menu size={18} />}
        </button>

        {/* Logo */}
        <div className="flex items-center gap-2 shrink-0">
          <img
            src="/quant-hub-icon.svg"
            alt="Quant Hub logo"
            width={28}
            height={28}
            className="w-7 h-7 rounded-md shrink-0"
          />
          <span className="font-serif text-base font-semibold tracking-tight text-foreground">
            Quant Hub
          </span>
        </div>

        {/* Project tabs — visible on all screen sizes (scrollable on mobile) */}
        <nav
          className="flex items-center border-l border-border pl-4 gap-1 overflow-x-auto scrollbar-none flex-1 max-w-[calc(100vw-200px)]"
          aria-label="Projects"
        >
          {projectNav.map((project) => {
            const isActive = activeProject === project.id;
            return (
              <button
                key={project.id}
                onClick={() => handleProjectClick(project.id)}
                className={cn(
                  "flex items-center gap-1.5 px-3 h-8 text-xs font-medium border transition-colors shrink-0",
                  isActive
                    ? "bg-foreground/8 text-foreground border-foreground/30"
                    : "bg-transparent text-muted-foreground border-transparent hover:border-border hover:text-foreground"
                )}
                aria-current={isActive ? "page" : undefined}
              >
                {getIcon(project.icon, 13)}
                <span>{project.shortLabel}</span>
              </button>
            );
          })}
        </nav>

        <div className="ml-auto flex items-center gap-2">
          <GlobalSearchBar ref={searchRef} />
          <NotificationBell />
          {isEnabled && !user && (
            <Button
              variant="outline"
              size="sm"
              onClick={openLogin}
              aria-label="Login as admin"
              className="h-8 gap-1.5 px-3"
            >
              <Lock size={13} />
              <span className="hidden sm:inline">Login</span>
            </Button>
          )}
          {isEnabled && user && (
            <>
              <span className="hidden sm:inline text-xs text-muted-foreground font-serif uppercase tracking-wider">
                {user.name}
              </span>
              <Button
                variant="ghost"
                size="sm"
                onClick={handleSignOut}
                aria-label="Sign out"
                className="h-8 gap-1.5 px-2"
              >
                <LogOut size={13} />
                <span className="hidden sm:inline">Sign out</span>
              </Button>
            </>
          )}
          <ThemeToggle />
          {isEnabled && (
            <LoginDialog open={loginOpen} onOpenChange={setLoginOpen} />
          )}
        </div>
      </header>

      {/* ── Live ticker tape (scrolling marquee of forex/index/metal/commodity/crypto quotes) ── */}
      <TickerTape />

      <div className="flex flex-1 overflow-hidden">
        {/* ── Sidebar ── */}
        <>
          {/* Mobile overlay */}
          {sidebarOpen && (
            <div
              className="fixed inset-0 bg-black/40 z-30 md:hidden"
              onClick={() => setSidebarOpen(false)}
            />
          )}

          <aside
            className={cn(
              "w-56 shrink-0 border-r border-border flex flex-col bg-background z-30",
              // On mobile the sidebar is `fixed` and must start below the
              // header (h-12 = 48px) AND the ticker tape (h-9 = 36px) → 84px.
              "fixed md:relative top-[5.25rem] bottom-12 md:inset-auto transition-transform duration-200",
              sidebarOpen ? "translate-x-0" : "-translate-x-full md:translate-x-0"
            )}
          >
            {/* Project label */}
            <div className="px-4 py-3 border-b border-border">
              <div className="flex items-center gap-2">
                <span
                  className="flex items-center justify-center w-6 h-6 border border-current"
                  style={{ color: currentProject.color }}
                >
                  {getIcon(currentProject.icon, 13)}
                </span>
                <span className="text-sm font-medium text-foreground font-serif">
                  {currentProject.label}
                </span>
              </div>
            </div>

            {/* Sections */}
            <nav className="flex-1 overflow-y-auto py-2" aria-label="Sections">
              {/* List the active project's sections */}
              {currentProject.sections.map((section, i) => {
                  const isActive = activeSection === section.id;
                  const prevSection = i > 0 ? currentProject.sections[i - 1] : null;
                  const showGroupHeader = section.group && section.group !== prevSection?.group;
                  return (
                    <div key={section.id}>
                      {showGroupHeader && (
                        <div className="px-4 pt-3 pb-1">
                          <span className="font-serif text-[10px] uppercase tracking-widest text-muted-foreground/50">
                            {section.group}
                          </span>
                        </div>
                      )}
                      <button
                        onClick={() => {
                          onSectionChange(section.id);
                          setSidebarOpen(false);
                        }}
                        className={cn(
                          "w-full flex items-center gap-2.5 px-4 py-2 text-sm transition-colors text-left",
                          isActive
                            ? "text-foreground font-medium border-l-2 border-foreground/60"
                            : "text-muted-foreground hover:text-foreground/80 hover:bg-foreground/3 border-l-2 border-transparent"
                        )}
                        aria-current={isActive ? "true" : undefined}
                      >
                        <span className="w-4 text-muted-foreground/70 flex-shrink-0">
                          {getIcon(section.icon, 14)}
                        </span>
                        <span>{section.label}</span>
                        {section.id === "study-guide" && reviewDueCount > 0 && (
                          <span
                            className="ml-auto text-[9px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-600 border border-amber-500/40"
                            title={`${reviewDueCount} skill(s) due for spaced review`}
                          >
                            {reviewDueCount} review
                          </span>
                        )}
                        {isActive && reviewDueCount === 0 && (
                          <ChevronRight size={12} className="ml-auto opacity-50" />
                        )}
                      </button>
                    </div>
                  );
                })}
            </nav>

          </aside>
        </>

        {/* ── Main content ── */}
        <main className="flex-1 overflow-y-auto">
          <div className="section-enter">{children}</div>
        </main>
      </div>

      {/* ── Sticky footer ── */}
      <footer className="h-9 shrink-0 border-t border-border bg-background flex items-center px-4 gap-4 text-xs text-muted-foreground">
        <span className="font-serif uppercase tracking-widest text-[10px]">
          {currentProject.label}
        </span>
        <span className="hidden sm:inline text-muted-foreground/70">
          ·
        </span>
        <span className="hidden sm:inline font-serif text-[10px] uppercase tracking-widest text-muted-foreground/70">
          {currentProject.tagline ?? "Strategy · Intelligence · Execution"}
        </span>
        <span className="ml-auto font-serif text-[10px] uppercase tracking-widest text-muted-foreground/70">
          Set in Lagos · with care
        </span>
      </footer>
    </div>
  );
}

