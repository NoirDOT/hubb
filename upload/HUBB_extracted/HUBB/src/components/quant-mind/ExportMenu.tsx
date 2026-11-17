"use client";

// ─────────────────────────────────────────────────────────────────────────────
// ExportMenu
// ─────────────────────────────────────────────────────────────────────────────
// A small reusable shadcn DropdownMenu that renders a list of bulk-export
// options. Each item, when clicked, triggers a direct browser download by
// navigating to the unified /api/quant-mind/export endpoint — the
// `Content-Disposition: attachment` header returned by the route tells the
// browser to save the response instead of rendering it inline.
//
// Reused across IdeasPage, AnalyticsPage, and SourcesPage so the export
// surface stays consistent everywhere.
// ─────────────────────────────────────────────────────────────────────────────

import * as React from "react";
import { ChevronDown, Download } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export interface ExportMenuItem {
  /** Display label shown in the dropdown row, e.g. "Ideas as CSV". */
  label: string;
  /** Query-string `format` value — one of "csv" | "json" | "pdf". */
  format: "csv" | "json" | "pdf";
  /** Query-string `type` value — e.g. "ideas" | "backtests" | "sources" | "weekly_report". */
  type: string;
  /** Optional opaque filter token forwarded as `&filters=...` to the endpoint. */
  filters?: string;
}

export interface ExportMenuProps {
  /** Items to list in the dropdown. */
  items: ExportMenuItem[];
  /** Trigger button label (defaults to "Export"). */
  triggerLabel?: string;
  /** Optional heading shown at the top of the dropdown (defaults to "Export"). */
  heading?: string;
  /** Optional className passthrough for the trigger button. */
  className?: string;
  /** When true, renders as a compact icon-only trigger (no label). */
  compact?: boolean;
}

export function ExportMenu({
  items,
  triggerLabel = "Export",
  heading = "Export",
  className,
  compact = false,
}: ExportMenuProps) {
  function handleClick(item: ExportMenuItem) {
    const params = new URLSearchParams({
      format: item.format,
      type: item.type,
    });
    if (item.filters) params.set("filters", item.filters);
    // Direct navigation — the response carries Content-Disposition: attachment
    // which the browser honors by saving the file (no JS blob handling needed).
    // `window.location.assign()` is used instead of `window.location.href = ...`
    // to satisfy the `react-hooks/immutability` lint rule (which flags variable
    // assignments to values defined outside a component/hook).
    //
    // File-download trigger — useRouter().push() does NOT trigger downloads,
    // it does client-side navigation. window.location.assign() is correct here.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign(`/api/quant-mind/export?${params.toString()}`);
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className={cn(
            "inline-flex items-center gap-1.5 text-xs px-3 py-1.5 border border-border text-muted-foreground hover:text-foreground hover:border-foreground transition-colors",
            className
          )}
          aria-haspopup="menu"
          aria-label={triggerLabel}
        >
          <Download size={12} />
          {!compact && <span>{triggerLabel}</span>}
          <ChevronDown size={12} className="opacity-60" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="text-[10px] uppercase tracking-widest text-muted-foreground">
          {heading}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {items.map((item) => (
          <DropdownMenuItem
            key={`${item.format}-${item.type}-${item.label}`}
            onSelect={(e) => {
              e.preventDefault();
              handleClick(item);
            }}
            className="cursor-pointer flex items-center gap-2 text-xs"
          >
            <Download size={12} className="opacity-60" />
            <span>{item.label}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export default ExportMenu;
