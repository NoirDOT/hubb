"use client";

// ─────────────────────────────────────────────────────────────────────────────
// notification-types — shared UI plumbing for the notification bell (AppShell
// header) and the full-page NotificationsPage (Quant Mind route).
//
// Mirrors the wire shape returned by GET /api/quant-mind/notifications (which
// in turn mirrors the QmNotificationLog Prisma row — every in-app field is
// nullable for legacy audit rows). Holds the type → icon + color map, the
// entityType → cross-project navigation map, and the relative-time formatter.
//
// Both consumers import from here so they share the same icon/color/nav logic
// without either of them having to import the server-side helper module
// (`src/lib/quant-mind/notifications.ts`) — Task 1F explicitly noted that the
// UI should call the API endpoints, not the helper directly, so the helper is
// kept server-only.
// ─────────────────────────────────────────────────────────────────────────────

import {
  Info,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Lightbulb,
  FlaskConical,
  Globe,
  BellRing,
  type LucideIcon,
} from "lucide-react";

// ── Public types ────────────────────────────────────────────────────────────

export type NotificationType =
  | "info"
  | "success"
  | "warning"
  | "error"
  | "idea"
  | "backtest"
  | "macro"
  | "alert";

export type NotificationEntityType =
  | "idea"
  | "backtest"
  | "article"
  | "macro"
  | "source"
  | "trade";

/**
 * Wire shape — what GET /api/quant-mind/notifications returns in `items[]`.
 * Mirrors the Prisma `QmNotificationLog` row (every in-app field is nullable
 * because legacy audit rows from the Discord/Telegram notifiers leave them
 * null). Consumers MUST defensively read every field with `?? ""` / null guards.
 */
export interface NotificationItem {
  id: string;
  channel?: string | null;
  messageType?: string | null;
  sentAt?: string | Date;
  status?: string;
  error?: string | null;
  type?: string | null;
  title?: string | null;
  message?: string | null;
  severity?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  readAt?: string | Date | null;
  createdAt?: string | Date;
  payload?: string;
}

export interface TypeMeta {
  Icon: LucideIcon;
  /** Tailwind text color class, e.g. "text-blue-500". */
  color: string;
  /** Human label, e.g. "Backtest" — shown as a chip on the full-page list. */
  label: string;
}

// ── Type → icon + color ─────────────────────────────────────────────────────

const FALLBACK_META: TypeMeta = {
  Icon: Info,
  color: "text-muted-foreground",
  label: "Info",
};

const TYPE_META: Record<NotificationType, TypeMeta> = {
  info: { Icon: Info, color: "text-blue-500", label: "Info" },
  success: { Icon: CheckCircle2, color: "text-emerald-500", label: "Success" },
  warning: { Icon: AlertTriangle, color: "text-amber-500", label: "Warning" },
  error: { Icon: XCircle, color: "text-red-500", label: "Error" },
  idea: { Icon: Lightbulb, color: "text-purple-500", label: "Idea" },
  backtest: { Icon: FlaskConical, color: "text-cyan-500", label: "Backtest" },
  // `macro` is the one notification category that uses indigo — explicitly
  // allowed by the task spec since this is a category icon, not the primary
  // theme.
  macro: { Icon: Globe, color: "text-indigo-500", label: "Macro" },
  alert: { Icon: BellRing, color: "text-rose-500", label: "Alert" },
};

export function getNotificationTypeMeta(
  type?: string | null
): TypeMeta {
  if (!type) return FALLBACK_META;
  return TYPE_META[type as NotificationType] ?? FALLBACK_META;
}

// ── Entity → cross-project navigation ───────────────────────────────────────
//
// Clicking a notification with `entityType` + `entityId` dispatches a
// `quant-hub:navigate` CustomEvent (the pattern Task 2I introduced in
// src/app/page.tsx). The page listener picks it up and switches the active
// project + section. The `entityId` is threaded through in the event detail
// so a downstream page (e.g. IdeasPage) could open the specific entity if it
// listens for the id.

export interface NotificationNavTarget {
  project: string;
  section: string;
  entityId?: string;
}

/**
 * Map an entityType → cross-project navigation target. Returns null for
 * unknown / missing entity types so callers can fall through gracefully.
 *
 * Note: `trade` → edgelog `trade-log` (the actual section id in mockData — the
 * task spec said "trades" but that section doesn't exist; the page.tsx
 * listener would otherwise fall back to the project's first section).
 */
export function getNotificationEntityNav(
  entityType?: string | null,
  entityId?: string | null
): NotificationNavTarget | null {
  if (!entityType) return null;
  const id = entityId || undefined;
  switch (entityType) {
    case "idea":
      return { project: "quantmind", section: "ideas", entityId: id };
    case "backtest":
      // Idea detail is opened by the IdeasPage if it listens for an idea id;
      // otherwise we just land on the ideas list. Either way the project +
      // section are the same.
      return { project: "quantmind", section: "ideas", entityId: id };
    case "macro":
      return { project: "quantmacro", section: "ai-analysis", entityId: id };
    case "article":
      return { project: "quantmind", section: "feed", entityId: id };
    case "source":
      return { project: "quantmind", section: "sources", entityId: id };
    case "trade":
      return { project: "edgelog", section: "trade-log", entityId: id };
    default:
      return null;
  }
}

/**
 * Dispatch the global cross-project navigation event. Returns true if a
 * navigation was dispatched, false if the entity type isn't navigable (or
 * window is undefined — SSR guard).
 *
 * Same pattern as the AiAnalysisPage "View in Quant Mind → Ideas" link.
 */
export function dispatchNotificationNav(
  entityType?: string | null,
  entityId?: string | null
): boolean {
  const nav = getNotificationEntityNav(entityType, entityId);
  if (!nav) return false;
  if (typeof window === "undefined") return false;
  window.dispatchEvent(
    new CustomEvent("quant-hub:navigate", {
      detail: {
        project: nav.project,
        section: nav.section,
        entityId: nav.entityId,
      },
    })
  );
  return true;
}

// ── Relative-time formatter ─────────────────────────────────────────────────

/**
 * Format a timestamp as a short relative string — "just now", "5m ago",
 * "3h ago", "2d ago". Beyond a week, falls back to a localized date.
 * Returns "" for missing/unparseable input.
 */
export function formatRelativeTime(
  input?: string | Date | null
): string {
  if (!input) return "";
  const ts =
    input instanceof Date ? input.getTime() : new Date(input).getTime();
  if (!Number.isFinite(ts)) return "";
  const diff = Date.now() - ts;
  if (diff < 0) return "in the future";
  if (diff < 5_000) return "just now";
  if (diff < 60_000) return `${Math.floor(diff / 1000)}s ago`;
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)}d ago`;
  return new Date(ts).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}
