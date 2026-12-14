"use client";

// ─────────────────────────────────────────────────────────────────────────────
// NotificationBell — header-mounted bell icon + popover dropdown.
//
// Sits in the AppShell top bar (next to the auth LoginButton / ThemeToggle).
// Polls the unread count every 30s (always — even when the popover is closed).
// When the popover opens: fetches the latest 20 notifications + auto-refreshes
// the list every 60s while open.
//
// Each notification:
//   • type icon (color-coded per the TYPE_META map)
//   • title (bold if unread)
//   • message (truncated to 2 lines via `line-clamp-2`)
//   • relative time
//   • "view" link only implied — clicking the whole row marks it read and
//     dispatches a `quant-hub:navigate` event to jump to the related entity
//     (idea / backtest / macro briefing / article / source / trade).
//   • per-row X button → DELETE
//   • bottom "Mark all read" → POST /read-all
//   • bottom "View all →" link → dispatches navigate to the NotificationsPage
//
// The bell is a global concern — it's visible on every project (Hub,
// QuantForge, Quant Mind, Quant Macro, EdgeLog).
// ─────────────────────────────────────────────────────────────────────────────

import { useCallback, useEffect, useRef, useState } from "react";
import { Bell, X, CheckCheck, Loader2 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import {
  type NotificationItem,
  getNotificationTypeMeta,
  dispatchNotificationNav,
  formatRelativeTime,
} from "./notification-types";

// ── Constants ───────────────────────────────────────────────────────────────

// Poll less often to save Vercel function calls and DB reads.
const POLL_UNREAD_INTERVAL_MS = 120_000;
const REFRESH_OPEN_LIST_INTERVAL_MS = 120_000;
const BELL_LIST_LIMIT = 20;

interface ListResponse {
  items: NotificationItem[];
  unreadCount: number;
  totalCount: number;
}

// ── Component ───────────────────────────────────────────────────────────────

export function NotificationBell() {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [totalCount, setTotalCount] = useState(0);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Tracks in-flight mutations so the 60s auto-refresh doesn't clobber an
  // optimistic local update that hasn't synced yet.
  const dirtyRef = useRef(false);

  // ── Fetch unread count (always — every 2 min) ────────────────────────────

  const fetchUnread = useCallback(async () => {
    try {
      const res = await fetch(
        "/api/quant-mind/notifications?unread=1&limit=1",
        { cache: "no-store" }
      );
      if (!res.ok) return;
      const data = (await res.json()) as ListResponse;
      setUnread(Math.max(0, data.unreadCount ?? 0));
      if (typeof data.totalCount === "number") {
        setTotalCount(data.totalCount);
      }
    } catch {
      // Network error — silently skip; the badge just won't update this tick.
    }
  }, []);

  useEffect(() => {
    void fetchUnread();
    const id = window.setInterval(fetchUnread, POLL_UNREAD_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [fetchUnread]);

  // ── Fetch the latest 20 for the dropdown ─────────────────────────────────

  const fetchList = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/quant-mind/notifications?limit=${BELL_LIST_LIMIT}`,
        { cache: "no-store" }
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      const data = (await res.json()) as ListResponse;
      setItems(data.items ?? []);
      setUnread(Math.max(0, data.unreadCount ?? 0));
      if (typeof data.totalCount === "number") {
        setTotalCount(data.totalCount);
      }
      dirtyRef.current = false;
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  // When the popover opens: fetch immediately + poll every 60s.
  useEffect(() => {
    if (!open) return;
    void fetchList();
    const id = window.setInterval(() => {
      // Skip the auto-refresh if there's a pending local mutation we
      // haven't synced yet — avoids clobbering optimistic state.
      if (dirtyRef.current) return;
      void fetchList();
    }, REFRESH_OPEN_LIST_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [open, fetchList]);

  // ── Actions ──────────────────────────────────────────────────────────────

  const handleMarkAllRead = useCallback(async () => {
    try {
      const res = await fetch("/api/quant-mind/notifications/read-all", {
        method: "POST",
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      const body = (await res.json().catch(() => ({}))) as {
        updated?: number;
      };
      // Optimistic update — flip every local row's readAt to now.
      const nowIso = new Date().toISOString();
      setItems((prev) =>
        prev.map((n) => (n.readAt ? n : { ...n, readAt: nowIso }))
      );
      setUnread(0);
      toast({
        title: "Marked all as read",
        description:
          body.updated != null && body.updated > 0
            ? `${body.updated} notification${body.updated === 1 ? "" : "s"} updated`
            : undefined,
      });
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      toast({
        title: "Failed to mark all as read",
        description: msg,
        variant: "destructive",
      });
    }
  }, [toast]);

  const handleDelete = useCallback(
    async (id: string) => {
      // Optimistic remove.
      const prev = items;
      const wasUnread = prev.find((n) => n.id === id)?.readAt == null;
      setItems((prev2) => prev2.filter((n) => n.id !== id));
      if (wasUnread) {
        setUnread((u) => Math.max(0, u - 1));
      }
      try {
        const res = await fetch(`/api/quant-mind/notifications/${id}`, {
          method: "DELETE",
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
      } catch (e: unknown) {
        // Roll back.
        setItems(prev);
        if (wasUnread) {
          setUnread((u) => u + 1);
        }
        const msg = e instanceof Error ? e.message : String(e);
        toast({
          title: "Failed to delete notification",
          description: msg,
          variant: "destructive",
        });
      }
    },
    [items, toast]
  );

  const handleClickNotification = useCallback(
    async (item: NotificationItem) => {
      // Optimistically mark as read.
      if (!item.readAt) {
        const nowIso = new Date().toISOString();
        setItems((prev) =>
          prev.map((n) =>
            n.id === item.id ? { ...n, readAt: nowIso } : n
          )
        );
        setUnread((u) => Math.max(0, u - 1));
        dirtyRef.current = true;
        // Fire PATCH in the background.
        try {
          await fetch(`/api/quant-mind/notifications/${item.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ read: true }),
          });
        } catch {
          // Swallow — the optimistic UI already reflects the intent; the
          // next poll will reconcile.
        }
      }

      // Try to navigate to the related entity. If the notification has no
      // entity link, we just leave the popover open.
      const navigated = dispatchNotificationNav(
        item.entityType,
        item.entityId
      );
      if (navigated) {
        setOpen(false);
      }
    },
    []
  );

  // ── Render ───────────────────────────────────────────────────────────────

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative h-8 w-8"
          aria-label={
            unread > 0
              ? `Notifications (${unread} unread)`
              : "Notifications"
          }
        >
          <Bell size={15} />
          {unread > 0 && (
            <span
              className={cn(
                "absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1",
                "flex items-center justify-center",
                "rounded-full bg-rose-500 text-white text-[10px] font-semibold leading-none",
                "ring-2 ring-background"
              )}
              aria-hidden="true"
            >
              {unread > 99 ? "99+" : unread}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={6}
        className="w-[380px] p-0"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-3 py-2 border-b border-border">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium text-foreground">
              Notifications
            </span>
            {unread > 0 && (
              <Badge
                variant="secondary"
                className="text-[10px] px-1.5 py-0 h-4 font-semibold"
              >
                {unread} unread
              </Badge>
            )}
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={handleMarkAllRead}
            disabled={unread === 0 || loading}
            className="h-7 text-xs gap-1 px-2"
          >
            <CheckCheck size={12} />
            Mark all read
          </Button>
        </div>

        {/* Body */}
        <div className="max-h-[420px] overflow-y-auto">
          {loading && items.length === 0 ? (
            <div className="flex items-center justify-center py-10">
              <Loader2
                size={16}
                className="animate-spin text-muted-foreground"
              />
            </div>
          ) : error ? (
            <div className="p-4 text-xs text-destructive">{error}</div>
          ) : items.length === 0 ? (
            <div className="px-4 py-8 text-center">
              <Bell
                size={20}
                className="mx-auto text-muted-foreground/40 mb-2"
              />
              <p className="text-xs text-muted-foreground max-w-[260px] mx-auto">
                No notifications yet. Run a backtest or AI briefing to see
                updates here.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {items.map((n) => {
                const meta = getNotificationTypeMeta(n.type);
                const { Icon, color } = meta;
                const unreadRow = !n.readAt;
                return (
                  <li
                    key={n.id}
                    className={cn(
                      "group relative px-3 py-2.5 transition-colors",
                      unreadRow
                        ? "bg-foreground/[0.03]"
                        : "hover:bg-foreground/[0.02]"
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => void handleClickNotification(n)}
                      className="block w-full text-left"
                    >
                      <div className="flex items-start gap-2.5 pr-5">
                        <Icon
                          size={14}
                          className={cn("mt-0.5 shrink-0", color)}
                        />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-baseline gap-2">
                            <p
                              className={cn(
                                "text-xs leading-tight truncate",
                                unreadRow
                                  ? "font-semibold text-foreground"
                                  : "font-medium text-foreground/80"
                              )}
                            >
                              {n.title || "(no title)"}
                            </p>
                            {unreadRow && (
                              <span className="w-1.5 h-1.5 rounded-full bg-rose-500 shrink-0" />
                            )}
                          </div>
                          {n.message && (
                            <p className="text-xs text-muted-foreground line-clamp-2 mt-0.5">
                              {n.message}
                            </p>
                          )}
                          <div className="flex items-center gap-1.5 mt-1 text-[10px] text-muted-foreground/70">
                            <span>{formatRelativeTime(n.createdAt)}</span>
                            {n.entityType && (
                              <span className="uppercase tracking-wider">
                                · {n.entityType}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </button>
                    {/* Delete (X) — appears on hover */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDelete(n.id);
                      }}
                      className="absolute top-1.5 right-1.5 p-1 rounded opacity-0 group-hover:opacity-100 hover:bg-foreground/10 transition-opacity"
                      aria-label="Delete notification"
                    >
                      <X size={12} className="text-muted-foreground" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Footer */}
        <div className="border-t border-border px-3 py-2 flex items-center justify-between text-[10px] text-muted-foreground">
          <span>
            {items.length > 0
              ? `Latest ${items.length}${totalCount > items.length ? ` of ${totalCount}` : ""}`
              : "No items"}
          </span>
          <button
            type="button"
            onClick={() => {
              // Jump to the full-page NotificationsPage.
              window.dispatchEvent(
                new CustomEvent("quant-hub:navigate", {
                  detail: {
                    project: "quantmind",
                    section: "notifications",
                  },
                })
              );
              setOpen(false);
            }}
            className="hover:text-foreground hover:underline underline-offset-2 font-medium"
          >
            View all →
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
