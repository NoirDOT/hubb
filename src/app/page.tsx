"use client";

import { useCallback, useEffect, useState } from "react";
import { Plus, Loader2 } from "lucide-react";
import { BottomNav, type View } from "@/components/edgelog-go/BottomNav";
import { TodayView } from "@/components/edgelog-go/TodayView";
import { CaptureView } from "@/components/edgelog-go/CaptureView";
import { LogView } from "@/components/edgelog-go/LogView";
import { ReviewView } from "@/components/edgelog-go/ReviewView";
import { PlaybooksView } from "@/components/edgelog-go/PlaybooksView";
import { fetchDash, seedDemo, stampCardApi, type DashboardData } from "@/components/edgelog-go/shared";
import { Toaster } from "@/components/ui/sonner";
import { toast } from "sonner";

export default function Home() {
  const [view, setView] = useState<View>("today");
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [stamping, setStamping] = useState(false);

  const load = useCallback(async () => {
    try {
      let d = await fetchDash();
      // First run: DB exists but is empty → seed sample data once so the
      // preview isn't blank, then refetch.
      if (!d.account || (d.recentTrades.length === 0 && d.todayEntries.length === 0)) {
        await seedDemo();
        d = await fetchDash();
        toast.success("Seeded sample data so you can explore.");
      }
      setData(d);
    } catch {
      setData(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const onStamp = useCallback(async () => {
    setStamping(true);
    try {
      const card = await stampCardApi("stamp");
      setData((d) => (d ? { ...d, stampCard: { ...card, stampedCount: card.boxes.filter((b) => b.stamped).length, totalCount: card.boxes.length, completedCards: card.completedCards, goalCount: card.goalCount } } : d));
      toast.success("Stamped — you followed the rules.");
    } catch {
      toast.error("Could not stamp.");
    } finally {
      setStamping(false);
    }
  }, []);

  const onResetCard = useCallback(async () => {
    setStamping(true);
    try {
      const card = await stampCardApi("reset");
      setData((d) => (d ? { ...d, stampCard: { ...card, stampedCount: 0, totalCount: card.boxes.length, completedCards: card.completedCards, goalCount: card.goalCount } } : d));
      toast("New 20-box card started.");
    } finally {
      setStamping(false);
    }
  }, []);

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <Toaster richColors position="top-center" />

      {/* Sticky top bar */}
      <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--card)]/80 backdrop-blur-md pt-safe">
        <div className="mx-auto flex max-w-md items-center justify-between px-4 py-2.5">
          <div className="flex items-center gap-2">
            <Logo />
            <div className="leading-none">
              <p className="text-sm font-semibold tracking-tight">EdgeLog Go</p>
              <p className="text-[10px] text-[var(--muted-foreground)]">process over outcomes</p>
            </div>
          </div>
          {data?.account && (
            <span className="rounded-full border border-[var(--border)] px-2 py-0.5 text-[10px] text-[var(--muted-foreground)]">
              {data.account.mode === "live" ? "Live book" : "Backtest"}
            </span>
          )}
        </div>
      </header>

      {/* Scrollable content */}
      <main className="mx-auto w-full max-w-md flex-1 pb-28">
        {loading || !data ? (
          <div className="flex h-[60vh] items-center justify-center">
            <Loader2 className="h-5 w-5 animate-spin text-[var(--muted-foreground)]" />
          </div>
        ) : (
          <>
            {view === "today" && (
              <TodayView
                data={data}
                onCapture={() => setView("capture")}
                onStamp={onStamp}
                onResetCard={onResetCard}
                stamping={stamping}
              />
            )}
            {view === "capture" && (
              <CaptureView playbooks={data.playbooks} onSaved={load} />
            )}
            {view === "log" && (
              <LogView trades={data.recentTrades} playbooks={data.playbooks} onAdded={load} />
            )}
            {view === "review" && (
              <ReviewView data={data} onSaved={load} />
            )}
            {view === "playbooks" && <PlaybooksView playbooks={data.playbooks} />}
          </>
        )}
      </main>

      {/* Floating capture button — always reachable on mobile */}
      {view !== "capture" && !loading && data && (
        <button
          onClick={() => setView("capture")}
          aria-label="Capture pre-trade entry"
          className="fixed bottom-20 right-4 z-30 flex h-14 w-14 items-center justify-center rounded-full bg-[var(--primary)] text-[var(--primary-foreground)] shadow-lg shadow-[var(--primary)]/30 transition active:scale-90"
          style={{ marginRight: "max(1rem, env(safe-area-inset-right))" }}
        >
          <Plus className="h-6 w-6" />
        </button>
      )}

      <BottomNav view={view} onChange={setView} />
    </div>
  );
}

function Logo() {
  return (
    <svg viewBox="0 0 32 32" className="h-7 w-7" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="var(--card)" stroke="var(--border)" />
      <path d="M7 21 L13 15 L17 18 L25 9" stroke="var(--primary)" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="25" cy="9" r="2.5" fill="var(--primary)" />
    </svg>
  );
}
