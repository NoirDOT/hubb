"use client";

import { useEffect, useState } from "react";
import { Bell, RefreshCw, CheckCircle2 } from "lucide-react";

interface NotificationRow {
  id: string;
  type: string;
  title: string;
  message: string;
  severity?: string;
  readAt: string | null;
  createdAt: string;
  entityType?: string | null;
  entityId?: string | null;
}

interface NotificationsResponse {
  items: NotificationRow[];
  unreadCount: number;
  totalCount: number;
}

export function NotificationsPage() {
  const [data, setData] = useState<NotificationsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/quant-mind/notifications?limit=50");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setData(await res.json());
    } catch (e: unknown) {
      setError((e instanceof Error ? e.message : String(e)) ?? "Failed to load notifications");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // Refresh every 30s so the user sees new notifications without manual refresh.
    const id = setInterval(load, 30_000);
    return () => clearInterval(id);
  }, []);

  const markAllRead = async () => {
    setMarkingAll(true);
    try {
      const res = await fetch("/api/quant-mind/notifications/read-all", {
        method: "POST",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await load();
    } catch (e: unknown) {
      setError((e instanceof Error ? e.message : String(e)) ?? "Failed to mark all as read");
    } finally {
      setMarkingAll(false);
    }
  };

  const severityColor = (s?: string) => {
    switch (s) {
      case "error":
        return "text-destructive";
      case "warning":
        return "text-amber-500 dark:text-amber-400";
      case "success":
        return "text-emerald-500 dark:text-emerald-400";
      default:
        return "text-muted-foreground";
    }
  };

  return (
    <div className="mx-auto max-w-4xl p-6">
      <div className="mb-6 flex items-center justify-between">
        <div className="flex items-center gap-2 text-foreground">
          <Bell className="h-6 w-6 text-yellow-500 dark:text-yellow-400" />
          <h1 className="text-2xl font-bold">Notification Center</h1>
          {data && (
            <span className="ml-2 text-xs text-muted-foreground font-serif">
              {data.unreadCount} unread / {data.totalCount} total
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={load}
            disabled={loading}
            className="flex items-center gap-1 rounded-lg border border-border px-3 py-2 text-sm font-medium text-foreground hover:bg-muted transition-colors disabled:opacity-50"
            title="Refresh"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          </button>
          {data && data.unreadCount > 0 && (
            <button
              onClick={markAllRead}
              disabled={markingAll}
              className="flex items-center gap-1 rounded-lg border border-border px-3 py-2 text-sm font-medium text-foreground hover:bg-muted transition-colors disabled:opacity-50"
              title="Mark all as read"
            >
              <CheckCircle2 className="h-4 w-4" />
              {markingAll ? "Marking…" : "Mark all read"}
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="mb-4 rounded-xl border border-destructive/30 p-4 text-sm text-destructive">
          {error}
        </div>
      )}

      <h2 className="mb-3 text-lg font-semibold text-foreground">Recent Notifications</h2>
      <div className="overflow-hidden rounded-xl border border-border">
        <table className="w-full text-sm">
          <thead className="bg-muted text-muted-foreground">
            <tr>
              <th className="px-4 py-2 text-left">Time</th>
              <th className="px-4 py-2 text-left">Type</th>
              <th className="px-4 py-2 text-left">Severity</th>
              <th className="px-4 py-2 text-left">Title / Message</th>
            </tr>
          </thead>
          <tbody className="text-foreground">
            {loading && !data && (
              <tr>
                <td colSpan={4} className="px-4 py-8 text-muted-foreground text-center">
                  Loading…
                </td>
              </tr>
            )}
            {data && data.items.length === 0 && (
              <tr>
                <td colSpan={4} className="px-4 py-8 text-muted-foreground text-center">
                  No notifications yet. The system emits notifications when ideas
                  are generated, backtests complete, or macro conditions trigger.
                </td>
              </tr>
            )}
            {data && data.items.map((n) => (
              <tr
                key={n.id}
                className={`border-t border-border ${n.readAt ? "opacity-60" : "bg-primary/5"}`}
              >
                <td className="px-4 py-2 text-muted-foreground whitespace-nowrap">
                  {new Date(n.createdAt).toLocaleString()}
                </td>
                <td className="px-4 py-2 font-serif text-[11px] uppercase">{n.type}</td>
                <td className={`px-4 py-2 ${severityColor(n.severity)}`}>
                  {n.severity ?? "—"}
                </td>
                <td className="px-4 py-2">
                  <div className="font-medium">{n.title}</div>
                  {n.message && (
                    <div className="text-xs text-muted-foreground mt-0.5">{n.message}</div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Note: the previous version of this page had four hardcoded "channels"
          (Email/Slack/Telegram/Discord) with non-functional toggle switches
          and three fake recent rows. The real notification API at
          /api/quant-mind/notifications exists and works — this version wires
          to it. The toggle switches for notification channels can be re-added
          when a notification-config API route is implemented. */}
    </div>
  );
}

export default NotificationsPage;
