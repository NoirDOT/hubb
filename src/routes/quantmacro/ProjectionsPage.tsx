"use client";

// Official projections panel: Fed SEP, ECB staff projections, BoJ Outlook,
// OECD Economic Outlook and IMF WEO, each with its publication date and
// source link. Shown separately from bank and market views. Below it is the
// sourced 2027 calendar (ECB/BoJ decisions, Japan local elections, US debt
// ceiling window). Windows are labelled as windows, never as exact dates.

import { useEffect, useState } from "react";
import { ExternalLink, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

interface ProjectionRow {
  metric: string;
  unit: string;
  values: Array<number | null>;
}

interface Projection {
  id: string;
  institution: string;
  document: string;
  view: string;
  published: string;
  meeting?: string | null;
  sourceUrl: string;
  basis: string;
  columns: string[];
  rows: ProjectionRow[];
  next?: { label: string; date: string | null } | null;
}

interface CalendarEntry {
  id: string;
  region: string;
  kind: "central_bank" | "election" | "window";
  institution?: string;
  event: string;
  date?: string;
  start?: string;
  end?: string;
  source: string;
  sourceUrl: string;
  note?: string;
}

interface CalendarNote {
  region: string;
  text: string;
  source: string;
}

interface Report {
  asof: string;
  disclaimer: string;
  institutions: Projection[];
  stale: Array<{ id: string; institution: string; reason: string }>;
  calendar: CalendarEntry[];
  calendarNotes: CalendarNote[];
  errors: string[];
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function fmtDate(iso?: string | null): string {
  if (!iso) return "date not confirmed";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}

function fmtValue(v: number | null): string {
  if (v == null || !Number.isFinite(v)) return "n/a";
  return v.toFixed(1);
}

function kindLabel(kind: CalendarEntry["kind"]): string {
  if (kind === "central_bank") return "Central bank";
  if (kind === "election") return "Election";
  return "Window";
}

function dateCell(e: CalendarEntry): string {
  if (e.kind === "window") {
    return `${fmtDate(e.start)} to ${fmtDate(e.end)}`;
  }
  return fmtDate(e.date);
}

export function ProjectionsPage() {
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setError(null);
    try {
      const res = await fetch("/api/quant-macro/projections", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setReport((await res.json()) as Report);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to load official projections");
    }
  }

  useEffect(() => {
    void load();
  }, []);

  if (!report && !error) {
    return (
      <div className="p-6 max-w-5xl">
        <div className="mb-6">
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
            Quant Macro
          </p>
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">
            Official Projections
          </h1>
        </div>
        <div className="flex items-center justify-center gap-2 border border-border bg-card py-12">
          <Loader2 size={16} className="animate-spin text-muted-foreground" />
          <span className="text-sm text-muted-foreground">Loading...</span>
        </div>
      </div>
    );
  }

  if (error || !report) {
    return (
      <div className="p-6 max-w-5xl">
        <div className="mb-6">
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
            Quant Macro
          </p>
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">
            Official Projections
          </h1>
        </div>
        <div className="border border-destructive/40 bg-destructive/5 p-4 text-center">
          <p className="text-sm text-foreground mb-2">
            Failed to load official projections
          </p>
          <button
            onClick={() => void load()}
            className="text-xs border border-border px-3 py-1.5 text-muted-foreground hover:text-foreground hover:border-foreground transition-colors"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  const hasIssues = report.errors.length > 0 || report.stale.length > 0;

  return (
    <div className="p-6 max-w-5xl">
      <div className="mb-4">
        <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
          Quant Macro
        </p>
        <h1 className="font-serif text-2xl md:text-3xl text-foreground">
          Official Projections
        </h1>
        <p className="mt-2 text-xs text-muted-foreground">
          Latest official releases as of {fmtDate(report.asof)}. Each card shows
          the publisher, the publication date and a link to the source.
        </p>
      </div>

      <div className="border border-border bg-muted/20 p-3 mb-6 text-xs text-muted-foreground leading-relaxed">
        {report.disclaimer ||
          "Official projections from central banks and multilateral institutions. They are staff or committee views, not market data. They do not feed the composite score, fair value or trade gates."}
      </div>

      {hasIssues && (
        <div className="border border-amber-500/40 bg-amber-500/5 p-3 mb-6 text-xs text-amber-700 dark:text-amber-300">
          {report.stale.map((s) => (
            <p key={s.id}>
              <span className="font-medium">{s.institution}:</span> {s.reason}
            </p>
          ))}
          {report.errors.map((e) => (
            <p key={e}>Data check: {e}</p>
          ))}
        </div>
      )}

      {/* Institution cards */}
      <div className="grid grid-cols-1 gap-4 mb-8">
        {report.institutions.map((p) => (
          <div key={p.id} className="border border-border bg-card p-4">
            <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="font-serif text-lg font-bold text-foreground">
                    {p.institution}
                  </h3>
                  <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-border text-muted-foreground">
                    Official source
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">{p.document}</p>
                <p className="text-[11px] text-muted-foreground mt-0.5">{p.view}</p>
              </div>
              <div className="text-right">
                <p className="font-tabular text-xs text-foreground">
                  Published {fmtDate(p.published)}
                </p>
                {p.meeting && (
                  <p className="text-[10px] text-muted-foreground">{p.meeting}</p>
                )}
              </div>
            </div>

            <div className="border border-border overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-muted/30 border-b border-border">
                    <th className="text-left px-3 py-1.5 text-[10px] uppercase tracking-wider text-muted-foreground font-normal">
                      Measure
                    </th>
                    {p.columns.map((c) => (
                      <th
                        key={c}
                        className={cn(
                          "text-right px-3 py-1.5 text-[10px] uppercase tracking-wider font-normal",
                          c.includes("2027")
                            ? "text-foreground bg-foreground/[0.04]"
                            : "text-muted-foreground",
                        )}
                      >
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {p.rows.map((row) => (
                    <tr key={row.metric} className="border-b border-border last:border-b-0">
                      <td className="px-3 py-1.5 text-xs text-muted-foreground">
                        {row.metric}
                      </td>
                      {row.values.map((v, i) => (
                        <td
                          key={p.columns[i]}
                          className={cn(
                            "px-3 py-1.5 font-tabular text-right text-sm",
                            p.columns[i]!.includes("2027") && "bg-foreground/[0.04] text-foreground",
                          )}
                        >
                          {fmtValue(v)}
                          <span className="text-muted-foreground/60 ml-0.5 text-[10px]">
                            {row.unit}
                          </span>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <p className="mt-2 text-[10px] text-muted-foreground/90">Basis: {p.basis}</p>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[10px] text-muted-foreground">
              <span>
                {p.next
                  ? `Next: ${p.next.label}${p.next.date ? ` (${fmtDate(p.next.date)})` : ""}`
                  : ""}
              </span>
              <a
                href={p.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 underline hover:text-foreground"
              >
                Source <ExternalLink size={10} />
              </a>
            </div>
          </div>
        ))}
      </div>

      {/* Sourced calendar */}
      <div className="mb-3">
        <h2 className="font-serif text-lg text-foreground">Sourced 2027 dates</h2>
        <p className="text-[11px] text-muted-foreground mt-0.5">
          Decision days and election days come from official schedules. Windows
          have no official exact date; they show the estimated range only.
        </p>
      </div>

      <div className="border border-border overflow-x-auto mb-3">
        <div className="min-w-[720px]">
          <div className="grid grid-cols-[190px_86px_1fr_150px] bg-muted/30 border-b border-border">
            <div className="px-3 py-2 text-[10px] uppercase tracking-wider text-muted-foreground">
              Date
            </div>
            <div className="px-3 py-2 text-[10px] uppercase tracking-wider text-muted-foreground">
              Type
            </div>
            <div className="px-3 py-2 text-[10px] uppercase tracking-wider text-muted-foreground">
              Event
            </div>
            <div className="px-3 py-2 text-[10px] uppercase tracking-wider text-muted-foreground">
              Source
            </div>
          </div>
          {report.calendar.map((e, i) => (
            <div
              key={e.id}
              className={cn(
                "grid grid-cols-[190px_86px_1fr_150px] border-b border-border",
                i === report.calendar.length - 1 && "border-b-0",
              )}
            >
              <div className="px-3 py-2 font-tabular text-xs text-foreground">
                {dateCell(e)}
              </div>
              <div className="px-3 py-2">
                <span
                  className={cn(
                    "text-[10px] uppercase tracking-wider px-1.5 py-0.5 border",
                    e.kind === "window"
                      ? "border-amber-500/50 text-amber-700 dark:text-amber-400"
                      : "border-border text-muted-foreground",
                  )}
                >
                  {kindLabel(e.kind)}
                </span>
              </div>
              <div className="px-3 py-2">
                <p className="text-xs text-foreground">{e.event}</p>
                {e.note && (
                  <p className="text-[10px] text-muted-foreground mt-0.5">{e.note}</p>
                )}
              </div>
              <div className="px-3 py-2 text-[10px] text-muted-foreground">
                <a
                  href={e.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 underline hover:text-foreground"
                >
                  {e.source} <ExternalLink size={10} />
                </a>
              </div>
            </div>
          ))}
        </div>
      </div>

      {report.calendarNotes.length > 0 && (
        <div className="space-y-1 mb-6">
          {report.calendarNotes.map((n) => (
            <p key={n.text} className="text-[11px] text-muted-foreground">
              <span className="text-foreground">{n.region}:</span> {n.text}{" "}
              <span className="text-muted-foreground/80">({n.source})</span>
            </p>
          ))}
        </div>
      )}

      <p className="text-[10px] text-muted-foreground/80">
        This panel holds official releases only. Bank and market forecasts are
        not used here and do not feed the composite score, fair value or trade
        gates. Figures are typed from the linked official release and carry its
        publication date. A release date in the future is shown as scheduled;
        check the source if a date has passed.
      </p>
    </div>
  );
}

export default ProjectionsPage;
