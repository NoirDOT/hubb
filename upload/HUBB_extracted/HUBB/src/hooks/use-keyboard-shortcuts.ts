"use client";

import { useEffect, useCallback } from "react";

interface ShortcutHandlerProps {
  onRefresh?: () => void;
  projectIds: string[];
  onSearchFocus?: () => void;
}

// Global keyboard shortcuts:
// Cmd+K / Ctrl+K → focus search bar
// R → refresh current workspace data
// 1-6 → switch between workspaces
// / → focus search/filter on current page
// Esc → close any open modal/dropdown
export function useKeyboardShortcuts({
  onRefresh,
  projectIds,
  onSearchFocus,
}: ShortcutHandlerProps) {
  const handleKey = useCallback(
    (e: KeyboardEvent) => {
      // Don't intercept when typing in inputs
      const tag = (e.target as HTMLElement)?.tagName;
      const isInput = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
      const isContentEditable = (e.target as HTMLElement)?.isContentEditable;

      // Cmd+K / Ctrl+K → search (works even in inputs)
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        onSearchFocus?.();
        return;
      }

      // Esc → blur active element (close modals/dropdowns)
      if (e.key === "Escape") {
        (document.activeElement as HTMLElement)?.blur();
        return;
      }

      // Don't intercept other shortcuts when typing
      if (isInput || isContentEditable) return;

      // R → refresh
      if (e.key === "r" || e.key === "R") {
        e.preventDefault();
        onRefresh?.();
        return;
      }

      // / → focus search on current page
      if (e.key === "/") {
        e.preventDefault();
        const searchInput = document.querySelector(
          'input[type="search"], input[placeholder*="search" i], input[placeholder*="filter" i], input[role="searchbox"]'
        ) as HTMLInputElement | null;
        searchInput?.focus();
        return;
      }

      // 1-6 → switch workspaces
      const num = parseInt(e.key);
      if (num >= 1 && num <= projectIds.length) {
        e.preventDefault();
        const projectId = projectIds[num - 1];
        // Dispatch the cross-project navigation event
        window.dispatchEvent(
          new CustomEvent("quant-hub:navigate", {
            detail: { project: projectId },
          })
        );
      }
    },
    [onRefresh, projectIds, onSearchFocus]
  );

  useEffect(() => {
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [handleKey]);
}
