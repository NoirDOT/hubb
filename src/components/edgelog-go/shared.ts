"use client";

// Shared types + API fetchers for EdgeLog Go.
// One dashboard endpoint powers the home screen; the rest are simple CRUD.

export interface ProcessEntry {
  id: string;
  accountId: string;
  date: string;
  instrument: string;
  session: string | null;
  timeframe: string | null;
  setup: string | null;
  playbookId: string | null;
  thoughts: string;
  emotionTag: string | null;
  futureReview: string; // "yes" | "no" | "unsure"
  futureReviewReason: string | null;
  ifThen: string | null;
  preMortem: string | null;
  screenshotDataUrl: string | null;
  declarationSigned: boolean;
  signature: string | null;
  signedAt: string | null;
  linkedTradeId: string | null;
  createdAt: string;
}

export interface Trade {
  id: string;
  ticket: string;
  symbol: string;
  direction: string;
  session: string | null;
  lots: number;
  entry: number;
  sl: number | null;
  tp: number | null;
  exit: number | null;
  commission: number;
  swap: number;
  grossProfit: number | null;
  netProfit: number | null;
  riskAmount: number | null;
  rMultiple: number | null;
  pips: number | null;
  pctReturn: number | null;
  openTime: string;
  closeTime: string | null;
  status: string;
  processEntryId: string | null;
  playbookId: string | null;
  setup: string | null;
  executedAsWritten: boolean | null;
  deviations: string | null;
  fixForNext: string | null;
  mistakes: string | null;
  rating: number | null;
}

export interface Playbook {
  id: string;
  name: string;
  description: string | null;
  rules: string | null;
  category: string | null;
  color: string;
}

export interface StampCard {
  id: string;
  name: string;
  boxes: { stamped: boolean; stampedAt?: string; processEntryId?: string }[];
  stampedCount: number;
  totalCount: number;
  completedCards: number;
  goalCount: number;
}

export interface Demon {
  id: string;
  name: string;
  count: number;
  killSwitchThreshold: number;
  killSwitch: boolean;
  lastSeen: string | null;
}

export interface Account {
  id: string;
  name: string;
  mode: string;
  startingBalance: number;
  riskPerTradePct: number;
  currency: string;
  balanceBlackout: boolean;
}

export interface DashboardData {
  account: Account | null;
  playbooks: Playbook[];
  stampCard: StampCard | null;
  todayEntries: ProcessEntry[];
  recentTrades: Trade[];
  kpis: {
    closedCount: number;
    openCount: number;
    winRate: number;
    totalR: number;
    netPnl: number;
    avgWin: number;
    avgLoss: number;
    expectancy: number;
    adherence: number;
  };
  equityCurve: { t: string; equity: number }[];
  demons: Demon[];
}

const ACCT = "default";

export async function fetchDash(): Promise<DashboardData> {
  const r = await fetch(`/api/edgelog/dash?accountId=${ACCT}`, { cache: "no-store" });
  if (!r.ok) throw new Error("dash failed");
  const d = await r.json();
  if (d.stampCard) {
    d.stampCard.boxes =
      typeof d.stampCard.boxes === "string" ? JSON.parse(d.stampCard.boxes) : d.stampCard.boxes;
  }
  return d;
}

export async function seedDemo(): Promise<void> {
  await fetch("/api/edgelog/seed", { method: "POST" });
}

export async function saveProcessEntry(body: Record<string, unknown>): Promise<ProcessEntry> {
  const r = await fetch("/api/edgelog/process-entries", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, accountId: ACCT }),
  });
  if (!r.ok) throw new Error("save failed");
  const d = await r.json();
  return d.entry;
}

export async function saveTrade(body: Record<string, unknown>): Promise<Trade> {
  const r = await fetch("/api/edgelog/trades", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, accountId: ACCT }),
  });
  if (!r.ok) throw new Error("save trade failed");
  const d = await r.json();
  return d.trade;
}

export async function stampCardApi(action: "stamp" | "reset", processEntryId?: string) {
  const r = await fetch(`/api/edgelog/stamp-card?accountId=${ACCT}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, processEntryId }),
  });
  if (!r.ok) throw new Error("stamp failed");
  const d = await r.json();
  if (d.card)
    d.card.boxes = typeof d.card.boxes === "string" ? JSON.parse(d.card.boxes) : d.card.boxes;
  return d.card as StampCard;
}

export async function saveWeekendReview(body: Record<string, unknown>) {
  const r = await fetch("/api/edgelog/weekend-reviews", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, accountId: ACCT }),
  });
  if (!r.ok) throw new Error("review failed");
  return r.json();
}

// ─── Belief checklist (from the Weekend Journal PDF) ──────────────────────
export const BELIEFS = [
  "Attachment to short-term wins and losses",
  "Lack of trust in the statistical edge of my strategy",
  "Tying my self-worth to trade outcomes",
  "Excessive fear of losing streaks / drawdowns",
  "The urge to \u201cbe right\u201d or hit a big one",
  "Trading out of boredom / just to have action",
] as const;

export const EMOTIONS = [
  { value: "calm", label: "Calm", color: "#10b981" },
  { value: "focused", label: "Focused", color: "#22d3ee" },
  { value: "fomo", label: "FOMO", color: "#f59e0b" },
  { value: "revenge", label: "Revenge", color: "#ef4444" },
  { value: "fear", label: "Fear", color: "#a855f7" },
  { value: "greed", label: "Greed", color: "#f97316" },
  { value: "bored", label: "Bored", color: "#64748b" },
];

export function fmtMoney(n: number | null | undefined, ccy = "USD") {
  if (n == null || !isFinite(n)) return "\u2014";
  const sign = n < 0 ? "-" : "";
  const sym = ccy === "USD" ? "$" : ccy + " ";
  return `${sign}${sym}${Math.abs(n).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
}

export function fmtR(n: number | null | undefined) {
  if (n == null || !isFinite(n)) return "\u2014";
  return `${n > 0 ? "+" : ""}${n.toFixed(2)}R`;
}

export function timeAgo(iso: string): string {
  const d = new Date(iso).getTime();
  const s = Math.floor((Date.now() - d) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export function dayLabel(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}
