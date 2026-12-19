"use client";

import { useEffect, useState, useCallback } from "react";
import { Bell, Send, Check, X, AlertCircle } from "lucide-react";
import { PageHeader } from "@/components/edgelog/period-selector";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";

interface Channels { discord: boolean; telegram: boolean; }

const TRIGGERS = [
  { emoji: "🛑", title: "Demon kill-switch breached", desc: "When an execution error hits its threshold — STOP TRADING alert.", severity: "high" },
  { emoji: "✅", title: "Stamp card complete (20/20)", desc: "You executed 100% per rules on 20 trades. Archive + new card.", severity: "medium" },
  { emoji: "📓", title: "Weekend review saved", desc: "Sunday recap with week stats, beliefs, and your do/stop/pause decision.", severity: "low" },
];

export function NotificationSettingsPage() {
  const [channels, setChannels] = useState<Channels>({ discord: false, telegram: false });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const { toast } = useToast();

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch("/api/edgelog/notify-channels");
      const d = await res.json();
      if (!res.ok || typeof d?.discord !== "boolean" || typeof d?.telegram !== "boolean") {
        throw new Error(d?.error || `HTTP ${res.status}`);
      }
      setChannels({ discord: !!d.discord, telegram: !!d.telegram });
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Network error");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function testSend() {
    setTesting(true);
    try {
      const res = await fetch("/api/edgelog/notify-test", { method: "POST" });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d?.error || `HTTP ${res.status}`);
      const sent: string[] = Array.isArray(d?.sent) ? d.sent : [];
      if (sent.length > 0) {
        toast({ title: `Test sent to ${sent.join(" + ")}`, duration: 3000 });
      } else {
        toast({ title: "No channels configured", variant: "destructive", duration: 3000 });
      }
    } catch (e) {
      toast({ title: "Test not sent", description: e instanceof Error ? e.message : "Network error", variant: "destructive", duration: 4000 });
    } finally {
      setTesting(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="Notification Settings"
        subtitle="Push journal alerts to your phone via Discord or Telegram."
        icon={<Bell size={20} />}
        right={
          <Button
            onClick={testSend}
            disabled={testing || loading || !!loadError || (!channels.discord && !channels.telegram)}
            style={{ borderRadius: 0, background: "var(--green)", color: "var(--paper)" }}
          >
            <Send size={14} style={{ marginRight: 6 }} />
            {testing ? "Sending…" : "Send test"}
          </Button>
        }
      />

      {/* Channel status */}
      <div style={{
        background: "var(--paper)", border: "1px solid var(--rule)",
        padding: 20, marginBottom: 20,
      }}>
        <h3 style={{ fontSize: 14, fontWeight: 600, color: "var(--text-1)", marginBottom: 12 }}>
          Channels
        </h3>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          <ChannelCard
            name="Discord"
            emoji="💬"
            configured={channels.discord}
            loading={loading}
            setupHint="Set DISCORD_WEBHOOK_URL in your .env (channel webhook URL)."
          />
          <ChannelCard
            name="Telegram"
            emoji="📱"
            configured={channels.telegram}
            loading={loading}
            setupHint="Create a bot via @BotFather, message it, then set TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID."
          />
        </div>
        {loadError && (
          <div style={{
            marginTop: 12, padding: 12,
            border: "1px solid var(--red)", background: "var(--red-soft)",
          }}>
            <p style={{ fontSize: 12, color: "var(--text-1)", lineHeight: 1.5 }}>
              <strong>Could not load channel status.</strong> {loadError}.{" "}
              <button onClick={load} style={{ textDecoration: "underline", cursor: "pointer" }}>Try again</button>
            </p>
          </div>
        )}
        {!loading && !loadError && !channels.discord && !channels.telegram && (
          <div style={{
            marginTop: 12, padding: 12,
            border: "1px solid var(--gold)", background: "var(--gold-soft)",
          }}>
            <p style={{ fontSize: 12, color: "var(--text-1)", lineHeight: 1.5 }}>
              <strong>Not configured yet.</strong> At least one channel must be set up in your{" "}
              <code style={{ fontFamily: "var(--font-geist-mono)", fontSize: 11 }}>.env</code> file
              before notifications will fire. Telegram gives you true push to your phone.
            </p>
          </div>
        )}
      </div>

      {/* Triggers */}
      <div style={{ background: "var(--paper)", border: "1px solid var(--rule)", padding: 20 }}>
        <h3 style={{ fontSize: 14, fontWeight: 600, color: "var(--text-1)", marginBottom: 12 }}>
          Notification Triggers
        </h3>
        <p style={{ fontSize: 12, color: "var(--text-3)", marginBottom: 16 }}>
          These fire automatically when the matching event happens in the journal.
        </p>
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {TRIGGERS.map(t => (
            <div key={t.title} style={{
              display: "flex", alignItems: "flex-start", gap: 12,
              padding: 12, border: "1px solid var(--rule)", background: "var(--paper-2)",
            }}>
              <span style={{ fontSize: 20 }}>{t.emoji}</span>
              <div style={{ flex: 1 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
                  <span style={{ fontSize: 13, fontWeight: 600, color: "var(--text-1)" }}>{t.title}</span>
                  <span style={{
                    fontSize: 9, padding: "1px 6px", fontWeight: 600,
                    background: t.severity === "high" ? "var(--red-soft)" : t.severity === "medium" ? "var(--gold-soft)" : "var(--green-soft)",
                    color: t.severity === "high" ? "var(--red)" : t.severity === "medium" ? "var(--gold)" : "var(--green)",
                  }}>
                    {t.severity.toUpperCase()}
                  </span>
                </div>
                <p style={{ fontSize: 11, color: "var(--text-3)", lineHeight: 1.4 }}>{t.desc}</p>
              </div>
              {(channels.discord || channels.telegram) ? (
                <Check size={16} style={{ color: "var(--green)" }} />
              ) : (
                <X size={16} style={{ color: "var(--text-4)" }} />
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Why not phone push (PWA)? */}
      <div style={{
        marginTop: 20, padding: 14,
        border: "1px solid var(--rule)", background: "var(--paper-2)",
      }}>
        <div style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
          <AlertCircle size={16} style={{ color: "var(--text-3)", flexShrink: 0, marginTop: 1 }} />
          <div>
            <p style={{ fontSize: 12, fontWeight: 600, color: "var(--text-1)", marginBottom: 4 }}>
              Why Telegram/Discord instead of native phone push?
            </p>
            <p style={{ fontSize: 11, color: "var(--text-3)", lineHeight: 1.5 }}>
              Native web-push (PWA) requires VAPID key generation, a service worker, and per-device
              subscription management. Telegram achieves the same "push to my phone" goal far more
              reliably and works on every device with one bot. Install Telegram on your phone, message
              your bot once, and you&apos;re done.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

function ChannelCard({ name, emoji, configured, loading, setupHint }: {
  name: string; emoji: string; configured: boolean; loading?: boolean; setupHint: string;
}) {
  return (
    <div style={{
      padding: 14, border: `1px solid ${configured ? "var(--green)" : "var(--rule)"}`,
      background: configured ? "var(--green-soft)" : "var(--paper-2)",
    }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ fontSize: 18 }}>{emoji}</span>
          <span style={{ fontSize: 13, fontWeight: 600, color: "var(--text-1)" }}>{name}</span>
        </div>
        <span style={{
          fontSize: 9, padding: "2px 6px", fontWeight: 600,
          background: configured ? "var(--green)" : "var(--bg-3)",
          color: configured ? "var(--paper)" : "var(--text-3)",
        }}>
          {loading ? "…" : configured ? "CONNECTED" : "NOT SET"}
        </span>
      </div>
      <p style={{ fontSize: 10, color: "var(--text-3)", lineHeight: 1.4 }}>{setupHint}</p>
    </div>
  );
}

export default NotificationSettingsPage;
