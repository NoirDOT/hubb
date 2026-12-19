"use client";

import { useState, useEffect, useMemo } from "react";
import {
 ListOrdered,
 Filter,
 ChevronLeft,
 ChevronRight,
 X,
 Star,
 Save,
 Tag,
 Search,
 ArrowUp,
 ArrowDown,
 Play,
 Database,
 Loader2,
 PenLine,
} from "lucide-react";
import { PageHeader } from "@/components/edgelog/period-selector";
import { fmtMoney, fmtPrice, fmtR } from "@/lib/analytics";
import {
 TradeChartGallery,
 TradeChartThumbs,
 type TradeImageMeta,
} from "@/components/edgelog/trade-charts";
import { useToast } from "@/hooks/use-toast";

interface Trade {
 id: string;
 ticket: number;
 symbol: string;
 direction: string;
 lots: number;
 openPrice: number;
 closePrice: number | null;
 sl: number | null;
 tp: number | null;
 profit: number | null;
 commission: number;
 swap: number;
 netProfit: number | null;
 rMultiple: number | null;
 openTime: string;
 closeTime: string | null;
 status: string;
 session: string | null;
 notes: string | null;
 // Outside chart link (TradingView, broker snapshot).
 chartUrl?: string | null;
 // Account or book label ("Main", "Prop 2", ...).
 book?: string | null;
 // Pictures the Telegram bot saved for this ticket.
 images?: TradeImageMeta[];
 setup: string | null;
 playbookId: string | null;
 playbook: { id: string; name: string; color: string } | null;
 emotion: string | null;
 mistakes: string | null;
 rating: number | null;
 tags: { tag: string }[];
 // Process-journal linkage
 processEntryId?: string | null;
 executedAsWritten?: boolean | null;
 deviations?: string | null;
 fixForNext?: string | null;
 // Confluence scoring
 confluenceChecks?: Record<string, boolean> | string | null;
}

interface ApiResponse {
 trades: Trade[];
 total: number;
 page: number;
 limit: number;
 pages: number;
}

export function TradeLogPage({ onReplayTrade }: { onReplayTrade?: (tradeId?: string) => void }) {
 const [trades, setTrades] = useState<Trade[]>([]);
 const [total, setTotal] = useState(0);
 const [page, setPage] = useState(1);
 const [pages, setPages] = useState(1);
 const [loading, setLoading] = useState(true);
 const [seeding, setSeeding] = useState(false);
 // UX (BATCH-EDGELOG-UX): added tag/session/winLoss/playbookId filters.
 // playbookId is initialized from `?playbookId=...` in the URL so the
 // PlaybooksPage "View Trades for this Strategy" button can pre-filter.
 const [filters, setFilters] = useState({
  status: "closed",
  direction: "all",
  symbol: "all",
  tag: "",
  session: "all",
  winLoss: "all",
  playbookId: "",
  book: "all",
 });
 const [symbols, setSymbols] = useState<string[]>([]);
 const [books, setBooks] = useState<string[]>([]);
 const [selectedTrade, setSelectedTrade] = useState<Trade | null>(null);
 const { toast } = useToast();

 // Read `playbookId` from the URL query string on initial mount so the
 // PlaybooksPage "View Trades for this Strategy" button can pre-filter
 // this list. The URL is cleared afterward so a refresh doesn't re-apply
 // a stale filter.
 useEffect(() => {
  if (typeof window === "undefined") return;
  const sp = new URLSearchParams(window.location.search);
  const pbId = sp.get("playbookId");
  if (pbId) {
   setFilters(f => ({ ...f, playbookId: pbId, status: "all" }));
   setPage(1);
   // Clear the URL param so a refresh doesn't re-apply a stale filter.
   try {
    sp.delete("playbookId");
    const qs = sp.toString();
    const newUrl = qs
     ? `${window.location.pathname}?${qs}`
     : window.location.pathname;
    window.history.replaceState({}, "", newUrl);
   } catch {
    /* replaceState can throw on cross-origin; safe to ignore */
   }
  }
 }, []);

 // Build the URLSearchParams for a fetch. Shared between the initial load,
 // the seed-sample refresh, and any future callers.
 const buildParams = (f: typeof filters, p: number) => {
  const params = new URLSearchParams({
   page: String(p),
   limit: "25",
   // days=0 means all time. Without it the API defaults to 30 days and
   // hides older trades from the log.
   days: "0",
   status: f.status,
   direction: f.direction,
   symbol: f.symbol,
   session: f.session,
   winLoss: f.winLoss,
   ...(f.book && f.book !== "all" ? { book: f.book } : {}),
  });
  if (f.tag.trim()) params.set("tag", f.tag.trim());
  if (f.playbookId) params.set("playbookId", f.playbookId);
  return params;
 };

 useEffect(() => {
  (async () => {
   setLoading(true);
   try {
    const params = buildParams(filters, page);
    const r = await fetch(`/api/edgelog/trades?${params}`);
    const j = await r.json();
    if (!r.ok || !Array.isArray(j?.trades)) {
      setTrades([]);
      setTotal(0);
      setPages(1);
      toast({ title: "Could not load trades", description: j?.error || `HTTP ${r.status}`, variant: "destructive" });
      return;
    }
    setTrades(j.trades);
    setTotal(j.total);
    setPages(j.pages);
   } catch (e) {
    setTrades([]);
    setTotal(0);
    setPages(1);
    toast({ title: "Could not load trades", description: e instanceof Error ? e.message : "Network error", variant: "destructive" });
   } finally {
    setLoading(false);
   }
  })();
 }, [page, filters]);

 useEffect(() => {
  (async () => {
   const r = await fetch("/api/edgelog/trades?limit=1&status=all");
   const j = await r.json();
   // Get unique symbols — fetch larger sample
   const r2 = await fetch("/api/edgelog/analytics?days=0");
   const j2 = await r2.json();
   if (j2.bySymbol) {
    setSymbols(j2.bySymbol.map((s: any) => s.key));
   }
   if (j2.byBook) {
    setBooks(j2.byBook.map((b: any) => b.key).filter(Boolean));
   }
  })();
 }, []);

 const handleSave = async (updated: Partial<Omit<Trade, 'tags'>> & { tags?: string[] }) => {
  if (!selectedTrade) return;
  try {
   const r = await fetch(`/api/edgelog/trades/${selectedTrade.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: selectedTrade.id, ...updated }),
   });
   const j = await r.json().catch(() => ({}));
   if (!r.ok) throw new Error(j?.error || `HTTP ${r.status}`);
   setTrades(prev => prev.map(t => t.id === j.id ? j : t));
   setSelectedTrade(j);
   toast({ title: "Saved", description: "Journal entry updated", duration: 2000 });
  } catch (e: unknown) {
   toast({
    title: "Not saved",
    description: (e instanceof Error ? e.message : String(e)) || "Failed to save",
    variant: "destructive",
   });
  }
 };

 // ── Seed sample data ────────────────────────────────────────────────────
 // One-click "Seed sample data" button on the empty state. Generates 60
 // trades + 4 playbooks + 3 notes via POST /api/edgelog/seed-sample so the
 // user can explore the journaling UX without running a CLI script.
 const handleSeedSample = async () => {
  setSeeding(true);
  try {
   const r = await fetch("/api/edgelog/seed-sample", { method: "POST" });
   const j = await r.json();
   if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
   toast({
    title: j.alreadySeeded ? "Already seeded" : "Sample data seeded",
    description: j.message,
    duration: 4000,
   });
   // Refresh trades + symbols
   setPage(1);
   setLoading(true);
   const params = buildParams(filters, 1);
   const refresh = await fetch(`/api/edgelog/trades?${params}`);
   const refreshJ = await refresh.json();
   if (refresh.ok && Array.isArray(refreshJ?.trades)) {
    setTrades(refreshJ.trades);
    setTotal(refreshJ.total);
    setPages(refreshJ.pages);
   }
   const r2 = await fetch("/api/edgelog/analytics?days=0");
   const j2 = await r2.json();
   if (j2.bySymbol) {
    setSymbols(j2.bySymbol.map((s: any) => s.key));
   }
  } catch (e: unknown) {
   toast({
    title: "Seed failed",
    description: (e instanceof Error ? e.message : String(e)) || "Failed to seed sample data",
    variant: "destructive",
   });
  } finally {
   setSeeding(false);
  }
 };

 return (
  <div className="p-5 md:p-8 max-w-[1600px] mx-auto">
   <PageHeader
    title="Trade Log"
    subtitle={`${total} total trades · showing page ${page} of ${pages}`}
    icon={<ListOrdered className="w-5 h-5" />}
   />

   {/* Filters */}
   <div className="edgelog-card p-4 mb-4">
    <div className="flex items-center gap-3 flex-wrap">
     <Filter className="w-4 h-4 text-[var(--text-3)]" />
     <FilterChip
      label="Status"
      value={filters.status}
      options={[
       { value: "all", label: "All" },
       { value: "closed", label: "Closed" },
       { value: "open", label: "Open" },
      ]}
      onChange={(v) => { setFilters(f => ({ ...f, status: v })); setPage(1); }}
     />
     <FilterChip
      label="Direction"
      value={filters.direction}
      options={[
       { value: "all", label: "All" },
       { value: "buy", label: "Long" },
       { value: "sell", label: "Short" },
      ]}
      onChange={(v) => { setFilters(f => ({ ...f, direction: v })); setPage(1); }}
     />
     <FilterChip
      label="Symbol"
      value={filters.symbol}
      options={[
       { value: "all", label: "All" },
       ...symbols.map(s => ({ value: s, label: s })),
      ]}
      onChange={(v) => { setFilters(f => ({ ...f, symbol: v })); setPage(1); }}
     />
     {/* Account/book filter — backend filters on Trade.book. "Main" covers
         the tag name `all` cannot express, so it matches rows with no book. */}
     <FilterChip
      label="Account"
      value={filters.book}
      options={[
       { value: "all", label: "All accounts" },
       ...(books.includes("Main") ? [] : [{ value: "Main", label: "Main" }]),
       ...books.map(b => ({ value: b, label: b })),
      ]}
      onChange={(v) => { setFilters(f => ({ ...f, book: v })); setPage(1); }}
     />
     {/* Session filter — backend filters on Trade.session */}
     <FilterChip
      label="Session"
      value={filters.session}
      options={[
       { value: "all", label: "All" },
       { value: "London", label: "London" },
       { value: "New York", label: "New York" },
       { value: "Asia", label: "Asia" },
      ]}
      onChange={(v) => { setFilters(f => ({ ...f, session: v })); setPage(1); }}
     />
     {/* Win/Loss filter — backend forces status=closed + netProfit comparison */}
     <FilterChip
      label="W/L"
      value={filters.winLoss}
      options={[
       { value: "all", label: "All" },
       { value: "wins", label: "Wins" },
       { value: "losses", label: "Losses" },
       { value: "breakeven", label: "Breakeven" },
      ]}
      onChange={(v) => { setFilters(f => ({ ...f, winLoss: v })); setPage(1); }}
     />
     {/* Tag filter — text input; matched as exact tag (case-sensitive per
         the API's `where.tags = { some: { tag } }` clause). */}
     <div className="flex items-center gap-2">
      <span className="label-mono">Tag</span>
      <div className="relative">
       <Search className="w-3 h-3 absolute left-2 top-1/2 -translate-y-1/2 text-[var(--text-3)] pointer-events-none" />
       <input
        type="text"
        value={filters.tag}
        onChange={(e) => { setFilters(f => ({ ...f, tag: e.target.value })); setPage(1); }}
        placeholder="any tag"
        className="bg-[var(--bg-3)] border border-[var(--rule)] pl-7 pr-3 py-1.5 text-[12px] font-serif font-medium focus:outline-none focus:ring-1 focus:ring-[var(--green)] w-[120px]"
       />
      </div>
     </div>
     {/* Playbook pre-filter chip (set from URL by PlaybooksPage) */}
     {filters.playbookId && (
      <button
       onClick={() => { setFilters(f => ({ ...f, playbookId: "" })); setPage(1); }}
       className="pill bg-[var(--purple-soft)] text-[var(--purple)] border border-[var(--purple)] flex items-center gap-1.5 cursor-pointer hover:opacity-80"
       title={`playbookId=${filters.playbookId} — click to clear`}
      >
       <Tag className="w-2.5 h-2.5" /> Strategy filter
       <X className="w-2.5 h-2.5" />
      </button>
     )}
     <div className="ml-auto text-[11px] font-serif text-[var(--text-3)]">
      {total} trades
     </div>
    </div>
   </div>

   {/* Trade table */}
   <div className="edgelog-card overflow-hidden">
    <div className="overflow-x-auto">
     <table className="w-full text-[12px]">
      <thead>
       <tr className="bg-[var(--bg-3)] border-b border-[var(--rule)]">
        <th className="text-left py-3 px-4 label-mono">Symbol</th>
        <th className="text-left py-3 px-3 label-mono">Dir</th>
        <th className="text-right py-3 px-3 label-mono">Lots</th>
        <th className="text-right py-3 px-3 label-mono">Entry</th>
        <th className="text-right py-3 px-3 label-mono">Exit</th>
        <th className="text-left py-3 px-3 label-mono">Open</th>
        <th className="text-center py-3 px-3 label-mono">Charts</th>
        <th className="text-left py-3 px-3 label-mono">During</th>
        <th className="text-left py-3 px-3 label-mono">After</th>
        <th className="text-left py-3 px-3 label-mono">Session</th>
        <th className="text-left py-3 px-3 label-mono">Setup</th>
        <th className="text-right py-3 px-3 label-mono">P&L</th>
        <th className="text-right py-3 px-3 label-mono">R</th>
        <th className="text-center py-3 px-3 label-mono">Rate</th>
       </tr>
      </thead>
      <tbody>
       {loading ? (
        Array.from({ length: 8 }).map((_, i) => (
         <tr key={i}>
          <td colSpan={14} className="py-4"><div className="skeleton h-8 mx-4"></div></td>
         </tr>
        ))
       ) : trades.length === 0 ? (
        <tr>
         <td colSpan={14} className="py-12 text-center">
          <Database className="w-8 h-8 text-[var(--text-3)] mx-auto mb-2 opacity-40" />
          <p className="text-sm text-[var(--text-2)] mb-1">No trades in your journal yet</p>
          <p className="text-[11px] text-[var(--text-3)] mb-4">
            Import a broker statement, or seed sample data to explore the journaling UX.
          </p>
          <button
            onClick={handleSeedSample}
            disabled={seeding}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[var(--bg-3)] border border-[var(--rule)] hover:border-[var(--purple)] hover:text-[var(--purple)] text-[12px] font-medium disabled:opacity-50 disabled:cursor-not-allowed transition"
          >
            {seeding ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <Database className="w-3 h-3" />
            )}
            {seeding ? "Seeding..." : "Seed sample data"}
          </button>
         </td>
        </tr>
       ) : trades.map((t, i) => (
        <TradeRow
         key={t.id}
         trade={t}
         onClick={() => setSelectedTrade(t)}
         onReplay={onReplayTrade ? () => onReplayTrade(t.id) : undefined}
         isAlt={i % 2 === 1}
        />
       ))}
      </tbody>
     </table>
    </div>

    {/* Pagination */}
    <div className="flex items-center justify-between p-4 border-t border-[var(--rule)]">
     <div className="text-[11px] font-serif text-[var(--text-3)]">
      Page {page} of {pages}
     </div>
     <div className="flex items-center gap-2">
      <button
       onClick={() => setPage(p => Math.max(1, p - 1))}
       disabled={page <= 1}
       className="px-3 py-1.5 bg-[var(--bg-3)] border border-[var(--rule)] disabled:opacity-40 disabled:cursor-not-allowed hover:bg-[var(--bg-4)] text-[12px] font-medium flex items-center gap-1"
      >
       <ChevronLeft className="w-3.5 h-3.5" /> Prev
      </button>
      <button
       onClick={() => setPage(p => Math.min(pages, p + 1))}
       disabled={page >= pages}
       className="px-3 py-1.5 bg-[var(--bg-3)] border border-[var(--rule)] disabled:opacity-40 disabled:cursor-not-allowed hover:bg-[var(--bg-4)] text-[12px] font-medium flex items-center gap-1"
      >
       Next <ChevronRight className="w-3.5 h-3.5" />
      </button>
     </div>
    </div>
   </div>

   {selectedTrade && (
    <TradeDrawer
     trade={selectedTrade}
     onClose={() => setSelectedTrade(null)}
     onSave={handleSave}
     onReplay={onReplayTrade ? () => onReplayTrade(selectedTrade.id) : undefined}
    />
   )}
  </div>
 );
}

function FilterChip({
 label, value, options, onChange,
}: {
 label: string;
 value: string;
 options: { value: string; label: string }[];
 onChange: (v: string) => void;
}) {
 return (
  <div className="flex items-center gap-2">
   <span className="label-mono">{label}</span>
   <select
    value={value}
    onChange={(e) => onChange(e.target.value)}
    className="bg-[var(--bg-3)] border border-[var(--rule)] px-3 py-1.5 text-[12px] font-serif font-medium focus:outline-none focus:ring-1 focus:ring-[var(--green)]"
   >
    {options.map(o => (
     <option key={o.value} value={o.value}>{o.label}</option>
    ))}
   </select>
  </div>
 );
}

// The bot writes notes as "[14:05 UTC, during] text" and
// "[16:22 UTC, after close] text" inside the trade note. These helpers pull
// the newest line of each kind out for the table columns.
function lastNote(
 notes: string | null | undefined,
 tag: "during" | "after close"
): string | null {
 if (!notes) return null;
 const lines = notes.split("\n").filter(l => l.includes(`, ${tag}]`));
 if (lines.length === 0) return null;
 return lines[lines.length - 1].replace(/^\[[^\]]*\]\s*/, "").trim() || null;
}

function NoteCell({ text }: { text: string | null }) {
 if (!text) {
  return <span className="text-[10px] text-[var(--text-4)] font-serif">—</span>;
 }
 return (
  <span
   className="block text-[10px] font-serif text-[var(--text-2)] leading-snug"
   style={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}
   title={text}
  >
   {text}
  </span>
 );
}

function TradeRow({ trade, onClick, onReplay, isAlt }: {
 trade: Trade;
 onClick: () => void;
 onReplay?: () => void;
 isAlt: boolean;
}) {
 const isWin = (trade.netProfit ?? 0) > 0;
 const isBuy = trade.direction === "buy";

 return (
  <tr
   onClick={onClick}
   className={`border-b border-[var(--border-soft)] cursor-pointer transition-colors hover:bg-[var(--bg-3)] ${isAlt ? "bg-[var(--bg-1)]" : ""}`}
  >
   <td className="py-3 px-4">
    <div className="flex items-center gap-2">
     {onReplay && (
      <button
       onClick={(e) => { e.stopPropagation(); onReplay(); }}
       className="w-7 h-7 bg-[var(--bg-3)] border border-[var(--rule)] hover:border-[var(--purple)] hover:text-[var(--purple)] text-[var(--text-3)] flex items-center justify-center transition"
       title="Replay this trade"
      >
       <Play className="w-3 h-3" fill="currentColor" />
      </button>
     )}
     <div>
      <div className="font-serif font-semibold text-[12px]">{trade.symbol}</div>
      <div className="text-[10px] text-[var(--text-3)] font-serif">#{trade.ticket}</div>
     </div>
    </div>
   </td>
   <td className="py-3 px-3">
    <span className={`pill ${isBuy ? "bg-[var(--green-soft)] text-[var(--green)]" : "bg-[var(--purple-soft)] text-[var(--purple)]"}`}>
     {isBuy ? <ArrowUp className="w-2.5 h-2.5" /> : <ArrowDown className="w-2.5 h-2.5" />}
     {isBuy ? "LONG" : "SHORT"}
    </span>
   </td>
   <td className="py-3 px-3 text-right font-serif">{(trade.lots ?? 0).toFixed(2)}</td>
   <td className="py-3 px-3 text-right font-serif">{fmtPrice(trade.openPrice)}</td>
   <td className="py-3 px-3 text-right font-serif">{trade.closePrice ? fmtPrice(trade.closePrice) : "—"}</td>
   <td className="py-3 px-3 text-[11px] font-serif text-[var(--text-2)]">
    {new Date(trade.openTime).toLocaleDateString("en-US", { month: "short", day: "2-digit" })}
    <div className="text-[10px] text-[var(--text-3)]">
     {new Date(trade.openTime).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false })}
    </div>
   </td>
   <td className="py-3 px-2 text-center align-middle" onClick={(e) => e.stopPropagation()}>
    {trade.images && trade.images.length > 0 ? (
     <TradeChartThumbs images={trade.images} />
    ) : trade.chartUrl ? (
     <a
      href={trade.chartUrl}
      target="_blank"
      rel="noreferrer"
      className="text-[10px] font-serif text-[var(--text-3)] hover:text-[var(--green)]"
     >
      link
     </a>
    ) : (
     <span className="text-[10px] text-[var(--text-4)] font-serif">—</span>
    )}
   </td>
   <td className="py-3 px-2 align-top max-w-[150px]">
    <NoteCell text={lastNote(trade.notes, "during")} />
   </td>
   <td className="py-3 px-2 align-top max-w-[150px]">
    <NoteCell text={lastNote(trade.notes, "after close")} />
   </td>
   <td className="py-3 px-3 text-[11px] text-[var(--text-2)]">{trade.session ?? "—"}</td>
   <td className="py-3 px-3 text-[11px] text-[var(--text-2)]">
    {trade.playbook?.name ?? trade.setup ?? "—"}
   </td>
   <td className={`py-3 px-3 text-right font-serif font-semibold ${isWin ? "text-profit" : "text-loss"}`}>
    {fmtMoney(trade.netProfit ?? 0, true)}
   </td>
   <td className={`py-3 px-3 text-right font-serif text-[11px] ${trade.rMultiple !== null && trade.rMultiple >= 0 ? "text-profit" : "text-loss"}`}>
    {fmtR(trade.rMultiple)}
   </td>
   <td className="py-3 px-3 text-center">
    {trade.rating ? (
     <div className="flex items-center justify-center gap-0.5">
      {[1, 2, 3, 4, 5].map(n => (
       <Star
        key={n}
        className={`w-2.5 h-2.5 ${n <= (trade.rating ?? 0) ? "text-[var(--gold)] fill-current" : "text-[var(--text-4)]"}`}
       />
      ))}
     </div>
    ) : (
     <span className="text-[10px] text-[var(--text-4)] font-serif">—</span>
    )}
   </td>
  </tr>
 );
}

function TradeDrawer({
 trade, onClose, onSave, onReplay,
}: {
 trade: Trade;
 onClose: () => void;
 onSave: (updated: Partial<Omit<Trade, 'tags'>> & { tags?: string[] }) => void;
 onReplay?: () => void;
}) {
 const [notes, setNotes] = useState(trade.notes ?? "");
 const [mistakes, setMistakes] = useState(trade.mistakes ?? "");
 const [setup, setSetup] = useState(trade.setup ?? "");
 const [chartUrl, setChartUrl] = useState(trade.chartUrl ?? "");
 const [book, setBook] = useState(trade.book ?? "");
 const [emotion, setEmotion] = useState(trade.emotion ?? "");
 const [tagInput, setTagInput] = useState("");
 const [tags, setTags] = useState<string[]>(trade.tags.map(t => t.tag));
 const [rating, setRating] = useState(trade.rating ?? 0);
 // ── Process Journal linkage ──
 // Fetches recent Process Entries for the same symbol so the user can link
 // the trade back to the pre-trade thought captured BEFORE the outcome.
 const [processEntryId, setProcessEntryId] = useState<string | null>(trade.processEntryId ?? null);
 const [candidateEntries, setCandidateEntries] = useState<any[]>([]);
 const [executedAsWritten, setExecutedAsWritten] = useState<boolean | null>(trade.executedAsWritten ?? null);
 const [deviations, setDeviations] = useState(trade.deviations ?? "");
 const [fixForNext, setFixForNext] = useState(trade.fixForNext ?? "");
 // ── Confluence scoring (JeaFx methodology) ──
 // Start from the trade's saved checks so saving does not wipe them to 0/5.
 const [confluence, setConfluence] = useState<Record<string, boolean>>(() => {
   let parsed: Record<string, unknown> = {};
   const raw = trade.confluenceChecks;
   if (raw && typeof raw === "object") parsed = raw as Record<string, unknown>;
   else if (typeof raw === "string") {
     try { parsed = JSON.parse(raw); } catch { parsed = {}; }
   }
   return {
     htfBias: !!parsed.htfBias,
     zoneFresh: !!parsed.zoneFresh,
     liquiditySwept: !!parsed.liquiditySwept,
     ltfBos: !!parsed.ltfBos,
     minRR: !!parsed.minRR,
   };
 });
 // ── Linked consequences of the audit ──
 // "Yes" → optionally stamp the card (one box). "No" → pick a demon to bump.
 const [stampOnSave, setStampOnSave] = useState(false);
 const [demonList, setDemonList] = useState<{id:string;name:string}[]>([]);
 const [bumpDemonId, setBumpDemonId] = useState<string | null>(null);

 useEffect(() => {
  fetch("/api/edgelog/demons")
   .then(r => r.json())
   .then(d => setDemonList((d.demons || []).map((x:any) => ({ id: x.id, name: x.name }))))
   .catch(() => {});
 }, []);

 useEffect(() => {
  if (!trade.symbol) return;
  fetch(`/api/edgelog/process-entries?limit=10`)
   .then(r => r.json())
   .then(d => {
     // Prefer same-symbol entries; fall back to recent ones from last 3 days.
     const all: any[] = d.entries || [];
     const same = all.filter((e: any) => e.instrument === trade.symbol);
     const others = all.filter((e: any) => e.instrument !== trade.symbol).slice(0, 4);
     setCandidateEntries([...same, ...others]);
   })
   .catch(() => setCandidateEntries([]));
 }, [trade.symbol]);

 const isWin = (trade.netProfit ?? 0) > 0;
 const isBuy = trade.direction === "buy";

 const addTag = () => {
  const t = tagInput.trim().toLowerCase();
  if (t && !tags.includes(t)) {
   setTags([...tags, t]);
  }
  setTagInput("");
 };

 const save = () => {
  onSave({
   notes: notes || null,
   chartUrl: chartUrl.trim() || null,
   book: book.trim() || null,
   mistakes: mistakes || null,
   setup: setup || null,
   emotion: emotion || null,
   rating: rating || null,
   tags,
   // Process-journal linkage
   processEntryId: processEntryId || null,
   executedAsWritten,
   deviations: deviations || null,
   fixForNext: fixForNext || null,
   // Confluence scoring
   confluenceChecks: confluence,
  });
  // ── Linked consequences of the audit (fire-and-forget) ──
  // One review → stamp the card (if Yes + toggled) AND bump a demon (if No + picked).
  if (executedAsWritten === true && stampOnSave) {
   fetch("/api/edgelog/stamp-card", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "stamp", processEntryId: processEntryId || undefined }),
   }).catch(() => {});
  }
  if (executedAsWritten === false && bumpDemonId) {
   const demon = demonList.find(d => d.id === bumpDemonId);
   if (demon) {
    fetch("/api/edgelog/demons", {
     method: "POST", headers: { "Content-Type": "application/json" },
     body: JSON.stringify({ name: demon.name, action: "bump" }),
    }).catch(() => {});
   }
  }
 };

 return (
  <div className="fixed inset-0 z-50 flex justify-end">
   <div
    className="absolute inset-0 bg-black/60 backdrop-blur-sm"
    onClick={onClose}
   />
   <div className="relative w-full max-w-md bg-[var(--bg-1)] border-l border-[var(--rule)] slide-in-right overflow-y-auto">
    {/* Header */}
    <div className="sticky top-0 bg-[var(--bg-1)] border-b border-[var(--rule)] p-5 z-10">
     <div className="flex items-start justify-between mb-3">
      <div>
       <div className="flex items-center gap-2 mb-1">
        <span className="font-serif font-bold text-[18px]">{trade.symbol}</span>
        <span className={`pill ${isBuy ? "bg-[var(--green-soft)] text-[var(--green)]" : "bg-[var(--purple-soft)] text-[var(--purple)]"}`}>
         {isBuy ? "LONG" : "SHORT"}
        </span>
       </div>
       <div className="text-[11px] text-[var(--text-3)] font-serif">
        #{trade.ticket} · {new Date(trade.openTime).toLocaleString("en-US", {
         month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
        })}
       </div>
      </div>
      <button
       onClick={onClose}
       className="p-2 hover:bg-[var(--bg-3)] text-[var(--text-3)] hover:text-[var(--text-1)]"
      >
       <X className="w-4 h-4" />
      </button>
     </div>

     {/* P&L summary */}
     <div className="grid grid-cols-3 gap-2 pt-3 border-t border-[var(--rule)]">
      <div>
       <div className="label-mono mb-1">Net P&L</div>
       <div className={`text-[18px] font-serif font-bold ${isWin ? "text-profit" : "text-loss"}`}>
        {fmtMoney(trade.netProfit ?? 0, true)}
       </div>
      </div>
      <div>
       <div className="label-mono mb-1">R Multiple</div>
       <div className={`text-[18px] font-serif font-bold ${trade.rMultiple !== null && trade.rMultiple >= 0 ? "text-profit" : "text-loss"}`}>
        {fmtR(trade.rMultiple)}
       </div>
      </div>
      <div>
       <div className="label-mono mb-1">Lots</div>
       <div className="text-[18px] font-serif font-bold">{(trade.lots ?? 0).toFixed(2)}</div>
      </div>
     </div>

     {/* Trade details */}
     <div className="grid grid-cols-2 gap-x-4 gap-y-2 mt-4 pt-4 border-t border-[var(--rule)] text-[11px] font-serif">
      <div className="flex justify-between"><span className="text-[var(--text-3)]">Entry</span><span>{fmtPrice(trade.openPrice)}</span></div>
      <div className="flex justify-between"><span className="text-[var(--text-3)]">Exit</span><span>{trade.closePrice ? fmtPrice(trade.closePrice) : "—"}</span></div>
      <div className="flex justify-between"><span className="text-[var(--text-3)]">Stop</span><span>{trade.sl ? fmtPrice(trade.sl) : "—"}</span></div>
      <div className="flex justify-between"><span className="text-[var(--text-3)]">Target</span><span>{trade.tp ? fmtPrice(trade.tp) : "—"}</span></div>
      <div className="flex justify-between"><span className="text-[var(--text-3)]">Session</span><span>{trade.session ?? "—"}</span></div>
      <div className="flex justify-between"><span className="text-[var(--text-3)]">Duration</span>
       <span>{trade.closeTime ?
        `${Math.round((new Date(trade.closeTime).getTime() - new Date(trade.openTime).getTime()) / 60000)}m`
        : "—"}</span>
      </div>
     </div>
    </div>

    {/* Journal form */}
    <div className="p-5 space-y-5">
     {/* ── Charts: the pictures the bot saved, and an outside link ── */}
     <div>
      <label className="label-mono block mb-2">Charts</label>
      <TradeChartGallery
       images={trade.images}
       ticket={trade.ticket}
       chartUrl={trade.chartUrl ?? null}
      />
      <input
       type="url"
       value={chartUrl}
       onChange={(e) => setChartUrl(e.target.value)}
       placeholder="TradingView or broker chart link"
       className="mt-2 w-full bg-[var(--bg-3)] border border-[var(--rule)] px-3 py-2 text-[12px] font-serif focus:outline-none focus:ring-1 focus:ring-[var(--green)]"
      />
      <p className="text-[10px] font-serif text-[var(--text-3)] mt-1">
       Save to keep this link. Send a picture to the Telegram bot to add a screenshot.
      </p>
     </div>

     {/* Account / book */}
     <div>
      <label className="label-mono block mb-2">Account / Book</label>
      <input
       type="text"
       value={book}
       onChange={(e) => setBook(e.target.value)}
       placeholder="e.g. Main, Prop 2, Deriv demo"
       className="w-full bg-[var(--bg-3)] border border-[var(--rule)] px-3 py-2 text-[12px] font-serif focus:outline-none focus:ring-1 focus:ring-[var(--green)]"
      />
      <p className="text-[10px] font-serif text-[var(--text-3)] mt-1">
       Keeps two books apart in the stats. Empty means the main account.
      </p>
     </div>

     {/* Playbook / Setup */}
     <div>
      <label className="label-mono block mb-2">Strategy / Setup</label>
      <div className="flex flex-wrap gap-1.5 mb-2">
       {["Continuation", "Fade", "Divergence", "Range break"].map((s) => (
        <button
         key={s}
         type="button"
         onClick={() => setSetup(s)}
         className={`px-2 py-1 border text-[10px] font-serif transition-colors ${setup === s ? "border-[var(--green)] bg-[var(--green-soft)] text-[var(--green)]" : "border-[var(--rule)] bg-[var(--bg-3)] text-[var(--text-2)] hover:border-[var(--green)]"}`}
        >
         {s}
        </button>
       ))}
      </div>
      <input
       type="text"
       value={setup}
       onChange={(e) => setSetup(e.target.value)}
       placeholder="e.g. OTE Resonance, Silver Bullet"
       className="w-full bg-[var(--bg-3)] border border-[var(--rule)] px-3 py-2 text-[12px] font-serif focus:outline-none focus:ring-1 focus:ring-[var(--green)]"
      />
      <p className="text-[10px] font-serif text-[var(--text-3)] mt-1">
       Macro setups: pick one before the release, never after the candle. The chart is only for the entry.
      </p>
     </div>

     {/* ── Process Journal Link (PDF: pre-trade thought → trade) ── */}
     <div>
      <label className="label-mono block mb-2 flex items-center gap-1.5">
       <PenLine className="w-3 h-3" /> Linked Process Entry
      </label>
      {processEntryId ? (
       <div className="bg-[var(--green-soft)] border border-[var(--green)] p-3">
        {(() => {
         const pe = candidateEntries.find(e => e.id === processEntryId);
         return pe ? (
          <>
           <div className="flex items-center justify-between mb-1">
            <span className="text-[12px] font-serif font-bold">{pe.instrument} · {pe.session ?? "—"}</span>
            <button onClick={() => setProcessEntryId(null)} className="text-[10px] text-[var(--red)]">unlink</button>
           </div>
           <p className="text-[11px] font-serif text-[var(--text-2)] line-clamp-2">{pe.thoughts}</p>
           {pe.futureReview && (
            <span className={`pill text-[9px] mt-1 ${pe.futureReview === "yes" ? "bg-[var(--green-soft)] text-[var(--green)]" : pe.futureReview === "no" ? "bg-[var(--red-soft)] text-[var(--red)]" : "bg-[var(--bg-3)] text-[var(--text-3)]"}`}>
             {pe.futureReview === "yes" ? "would repeat" : pe.futureReview === "no" ? "forcing it" : "not sure"}
            </span>
           )}
          </>
         ) : <span className="text-[11px] text-[var(--text-3)]">Linked entry (not in current list).</span>;
        })()}
       </div>
      ) : candidateEntries.length === 0 ? (
       <p className="text-[11px] font-serif text-[var(--text-3)] italic">No recent Process Entries. Capture one in the Process Journal before the next trade.</p>
      ) : (
       <div className="flex flex-col gap-1.5 max-h-40 overflow-y-auto">
        {candidateEntries.map(pe => (
         <button
          key={pe.id}
          onClick={() => setProcessEntryId(pe.id)}
          className="text-left bg-[var(--bg-3)] border border-[var(--rule)] hover:border-[var(--green)] p-2 transition-colors"
         >
          <div className="flex items-center justify-between mb-0.5">
           <span className="text-[11px] font-serif font-bold">{pe.instrument}</span>
           <span className="text-[9px] text-[var(--text-3)]">{new Date(pe.date).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" })}</span>
          </div>
          <p className="text-[10px] font-serif text-[var(--text-3)] line-clamp-1">{pe.thoughts}</p>
         </button>
        ))}
       </div>
      )}
     </div>

     {/* ── Employee-Mode post-execution audit (process only — no P/L) ── */}
     <div className="bg-[var(--bg-2)] border border-[var(--rule)] p-3 space-y-3">
      <label className="label-mono block text-[var(--text-3)]">EMPLOYEE-MODE AUDIT (process only)</label>
      <div>
       <span className="text-[11px] font-serif text-[var(--text-2)] mr-2">Executed 100% as written?</span>
       <button
        onClick={() => setExecutedAsWritten(true)}
        className={`pill text-[10px] mr-1 ${executedAsWritten === true ? "bg-[var(--green-soft)] text-[var(--green)] border border-[var(--green)]" : "bg-[var(--bg-3)] border border-[var(--rule)]"}`}
       >Yes</button>
       <button
        onClick={() => setExecutedAsWritten(false)}
        className={`pill text-[10px] ${executedAsWritten === false ? "bg-[var(--red-soft)] text-[var(--red)] border border-[var(--red)]" : "bg-[var(--bg-3)] border border-[var(--rule)]"}`}
       >No</button>
      </div>
      {executedAsWritten === false && (
       <>
        <div>
         <label className="label-mono block mb-1">Deviations (what / why)</label>
         <textarea value={deviations} onChange={e => setDeviations(e.target.value)} rows={2}
          placeholder="What did you do differently from the rules, and why?"
          className="w-full bg-[var(--bg-3)] border border-[var(--rule)] px-3 py-2 text-[12px] font-serif focus:outline-none focus:ring-1 focus:ring-[var(--red)]"
         />
        </div>
        <div>
         <label className="label-mono block mb-1">Fix for next time (one sentence)</label>
         <input value={fixForNext} onChange={e => setFixForNext(e.target.value)}
          placeholder="e.g. Wait for the 5m BOS confirmation before entering."
          className="w-full bg-[var(--bg-3)] border border-[var(--rule)] px-3 py-2 text-[12px] font-serif focus:outline-none focus:ring-1 focus:ring-[var(--gold)]"
         />
        </div>
        {/* Demon picker — bump on save */}
        {demonList.length > 0 && (
         <div>
          <label className="label-mono block mb-1">Tag a demon (bumps on save)</label>
          <div className="flex flex-wrap gap-1.5">
           {demonList.map(d => (
            <button key={d.id} onClick={() => setBumpDemonId(bumpDemonId === d.id ? null : d.id)}
             className={`pill text-[10px] cursor-pointer ${bumpDemonId === d.id ? "bg-[var(--red-soft)] text-[var(--red)] border border-[var(--red)]" : "bg-[var(--bg-3)] text-[var(--text-3)] border border-[var(--rule)]"}`}>
             {d.name}
            </button>
           ))}
          </div>
         </div>
        )}
       </>
      )}
      {executedAsWritten === true && (
       <label className="flex items-center gap-2 text-[11px] font-serif text-[var(--text-2)] cursor-pointer">
        <input type="checkbox" checked={stampOnSave} onChange={e => setStampOnSave(e.target.checked)} className="accent-[var(--green)]" />
        Stamp the card (I followed the rules)
       </label>
      )}
     </div>

     {/* ── Confluence scoring (JeaFx) ── */}
     <div className="bg-[var(--bg-2)] border border-[var(--rule)] p-3 space-y-2">
      <label className="label-mono block text-[var(--text-3)]">
       CONFLUENCE SCORE ({Object.values(confluence).filter(Boolean).length}/5)
      </label>
      {[
        { key: "htfBias", label: "HTF bias aligned (trend, not consolidation)" },
        { key: "zoneFresh", label: "Zone fresh (One-Tap Rule — first retest)" },
        { key: "liquiditySwept", label: "Liquidity swept before entry (EQH/EQL/IRL)" },
        { key: "ltfBos", label: "LTF BOS confirmed (body close, not wick)" },
        { key: "minRR", label: "Minimum 1:3 R:R to logical target" },
      ].map(c => (
        <label key={c.key} className="flex items-center gap-2 text-[11px] font-serif text-[var(--text-2)] cursor-pointer">
         <input type="checkbox" checked={confluence[c.key]} onChange={e => setConfluence({...confluence, [c.key]: e.target.checked})} className="accent-[var(--green)]" />
         {c.label}
        </label>
      ))}
     </div>

     {/* Emotion */}
     <div>
      <label className="label-mono block mb-2">Emotion</label>
      <div className="flex flex-wrap gap-1.5">
       {["Focused", "Confident", "Patient", "Calm", "Anxious", "FOMO", "Revenge", "Tilt"].map(em => (
        <button
         key={em}
         onClick={() => setEmotion(emotion === em ? "" : em)}
         className={`pill cursor-pointer transition-colors ${
          emotion === em
           ? em === "Tilt" || em === "Revenge" || em === "FOMO" || em === "Anxious"
            ? "bg-[var(--red-soft)] text-[var(--red)] border border-[var(--red)]"
            : "bg-[var(--green-soft)] text-[var(--green)] border border-[var(--green)]"
           : "bg-[var(--bg-3)] text-[var(--text-2)] border border-[var(--rule)] hover:bg-[var(--bg-4)]"
         }`}
        >
         {em}
        </button>
       ))}
      </div>
     </div>

     {/* Rating */}
     <div>
      <label className="label-mono block mb-2">Execution Rating</label>
      <div className="flex items-center gap-1">
       {[1, 2, 3, 4, 5].map(n => (
        <button
         key={n}
         onClick={() => setRating(rating === n ? 0 : n)}
         className="p-1"
        >
         <Star
          className={`w-6 h-6 transition-colors ${
           n <= rating ? "text-[var(--gold)] fill-current" : "text-[var(--text-4)] hover:text-[var(--text-3)]"
          }`}
         />
        </button>
       ))}
       <span className="ml-2 text-[11px] font-serif text-[var(--text-3)]">
        {rating ? `${rating}/5` : "Not rated"}
       </span>
      </div>
     </div>

     {/* Tags */}
     <div>
      <label className="label-mono block mb-2 flex items-center gap-1.5">
       <Tag className="w-3 h-3" /> Tags
      </label>
      <div className="flex flex-wrap gap-1.5 mb-2">
       {tags.map(t => (
        <span key={t} className="pill bg-[var(--blue-soft)] text-[var(--blue)] flex items-center gap-1">
         {t}
         <button onClick={() => setTags(tags.filter(x => x !== t))}>
          <X className="w-2.5 h-2.5" />
         </button>
        </span>
       ))}
      </div>
      <input
       type="text"
       value={tagInput}
       onChange={(e) => setTagInput(e.target.value)}
       onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addTag(); } }}
       placeholder="Type a tag and press Enter"
       className="w-full bg-[var(--bg-3)] border border-[var(--rule)] px-3 py-2 text-[12px] font-serif focus:outline-none focus:ring-1 focus:ring-[var(--green)]"
      />
     </div>

     {/* Notes */}
     <div>
      <label className="label-mono block mb-2">Trade Notes</label>
      <p className="text-[10px] font-serif text-[var(--text-3)] mb-1.5">
       Write the chain: catalyst → surprise → repricing → entry → review. Grade the read first, then the result.
      </p>
      <textarea
       value={notes}
       onChange={(e) => setNotes(e.target.value)}
       rows={4}
       placeholder="Catalyst? Surprise vs forecast? What repriced? Where was the entry? What did the review show?"
       className="w-full bg-[var(--bg-3)] border border-[var(--rule)] px-3 py-2 text-[12px] focus:outline-none focus:ring-1 focus:ring-[var(--green)] resize-none"
      />
     </div>

     {/* Mistakes */}
     <div>
      <label className="label-mono block mb-2">Mistakes / Lessons</label>
      <textarea
       value={mistakes}
       onChange={(e) => setMistakes(e.target.value)}
       rows={3}
       placeholder="What would you do differently? What did you learn?"
       className="w-full bg-[var(--bg-3)] border border-[var(--rule)] px-3 py-2 text-[12px] focus:outline-none focus:ring-1 focus:ring-[var(--green)] resize-none"
      />
     </div>

     <button
      onClick={save}
      className="w-full py-2.5 bg-[var(--green)] text-[var(--bg-0)] font-semibold text-[13px] hover:opacity-90 flex items-center justify-center gap-2 transition-opacity"
     >
      <Save className="w-4 h-4" /> Save Journal Entry
     </button>

     {onReplay && (
      <button
       onClick={onReplay}
       className="w-full py-2.5 bg-[var(--bg-3)] border border-[var(--purple)] text-[var(--purple)] font-semibold text-[13px] hover:bg-[var(--purple-soft)] flex items-center justify-center gap-2 transition"
      >
       <Play className="w-4 h-4" fill="currentColor" /> Replay This Trade
      </button>
     )}
    </div>
   </div>
  </div>
 );
}

export default TradeLogPage;
