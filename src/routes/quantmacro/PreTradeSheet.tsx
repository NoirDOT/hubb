"use client";

// PreTradeSheet — map the release before it prints (from @ridajarid2's field
// guide, echoed by @Capital_Hungry's pre-release NFP pack and MRKT's
// calendar playbooks): forecast · what futures already price · the one
// number that changes the policy path · where the dollar sits · the level
// where acceptance/rejection will show. Fields persist per event in
// localStorage. Institutional forecast ranges are paid data (not in the
// free ForexFactory feed), so "Pricing / range" is a manual field — fill it
// from your own source; the app does not invent a range.

import { useEffect, useMemo, useState } from "react";
import type { CalendarEvent } from "@/types/quant-macro";
import {
  PRETRADE_FIVE_CHECKS,
  buildReleaseBranches,
  preTradeSheetKey,
  type PreTradeSheetFields,
} from "@/lib/quant-macro/pre-trade-sheet";

const EMPTY: PreTradeSheetFields = {
  pricing: "",
  coreReading: "",
  pathChanger: "",
  dollarLean: "flat",
  level: "",
  weakestLink: "",
};

function loadFields(key: string): PreTradeSheetFields {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return EMPTY;
    return { ...EMPTY, ...(JSON.parse(raw) as Partial<PreTradeSheetFields>) };
  } catch {
    return EMPTY;
  }
}

export function PreTradeSheet({ events }: { events: CalendarEvent[] }) {
  const candidates = useMemo(
    () =>
      events.filter(
        (e) => e.importance === "high" || e.importance === "medium",
      ),
    [events],
  );
  const [sel, setSel] = useState(0);
  const ev = candidates[Math.min(sel, Math.max(0, candidates.length - 1))];
  const [fields, setFields] = useState<PreTradeSheetFields>(EMPTY);

  useEffect(() => {
    if (ev) setFields(loadFields(preTradeSheetKey(ev)));
  }, [ev?.date, ev?.time, ev?.currency, ev?.event]);

  if (!ev) return null;

  const key = preTradeSheetKey(ev);
  const update = (patch: Partial<PreTradeSheetFields>) => {
    setFields((prev) => {
      const next = { ...prev, ...patch };
      try {
        window.localStorage.setItem(key, JSON.stringify(next));
      } catch {
        // storage unavailable — sheet still works in-memory for this session
      }
      return next;
    });
  };

  const branches = buildReleaseBranches(ev);
  const inputCls =
    "w-full bg-background border border-border px-2 py-1.5 text-xs text-foreground placeholder:text-muted-foreground/60";
  const labelCls =
    "text-[10px] uppercase tracking-wider text-muted-foreground block mb-1";

  return (
    <div className="border border-border bg-card p-4 mb-4">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
        <div>
          <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
            Pre-trade sheet — map it before it prints
          </p>
          <p className="text-sm text-foreground mt-0.5">
            {ev.currency} · {ev.event} · {ev.date} {ev.time}
          </p>
          <p className="text-xs text-muted-foreground">
            Forecast {ev.forecast || "—"} · Previous {ev.previous || "—"}
            {ev.actual ? ` · Actual ${ev.actual}` : ""}
          </p>
        </div>
        {candidates.length > 1 && (
          <select
            className={inputCls + " w-auto"}
            value={sel}
            onChange={(e) => setSel(Number(e.target.value))}
            aria-label="Release to map"
          >
            {candidates.map((c, i) => (
              <option key={i} value={i}>
                {c.time} {c.currency} {c.event}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Five checks (Lodestar rule 19): Event → Surprise → Pricing → Divergence → Risk */}
      <div className="flex flex-wrap items-center gap-1.5 mb-3 text-[10px] font-mono uppercase tracking-wider text-muted-foreground">
        {PRETRADE_FIVE_CHECKS.map((step, i) => (
          <span key={step} className="flex items-center gap-1.5">
            <span className="border border-border px-1.5 py-0.5 text-foreground">{step}</span>
            {i < PRETRADE_FIVE_CHECKS.length - 1 && <span aria-hidden>→</span>}
          </span>
        ))}
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 mb-3">
        <div>
          <label className={labelCls} htmlFor="pts-pricing">
            Pricing / range (from futures)
          </label>
          <input
            id="pts-pricing"
            className={inputCls}
            placeholder="e.g. 10bp hike priced; core >0.3% m/m = hot"
            value={fields.pricing}
            onChange={(e) => update({ pricing: e.target.value })}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="pts-core">
            Core vs forecast
          </label>
          <input
            id="pts-core"
            className={inputCls}
            placeholder="Core counts, not the headline (e.g. core 0.2% vs 0.3% fc)"
            value={fields.coreReading}
            onChange={(e) => update({ coreReading: e.target.value })}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="pts-path">
            Path-changer number
          </label>
          <input
            id="pts-path"
            className={inputCls}
            placeholder="The one number that changes the next move"
            value={fields.pathChanger}
            onChange={(e) => update({ pathChanger: e.target.value })}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="pts-dollar">
            Dollar into the print
          </label>
          <select
            id="pts-dollar"
            className={inputCls}
            value={fields.dollarLean}
            onChange={(e) => update({ dollarLean: e.target.value })}
          >
            <option value="rising">Rising</option>
            <option value="falling">Falling</option>
            <option value="flat">Flat</option>
          </select>
        </div>
        <div>
          <label className={labelCls} htmlFor="pts-level">
            Acceptance / rejection level
          </label>
          <input
            id="pts-level"
            className={inputCls}
            placeholder="e.g. gold back under $3,800 = rejected"
            value={fields.level}
            onChange={(e) => update({ level: e.target.value })}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="pts-weakest">
            Weakest link
          </label>
          <input
            id="pts-weakest"
            className={inputCls}
            placeholder="Name the weakest link and what data would break it"
            value={fields.weakestLink}
            onChange={(e) => update({ weakestLink: e.target.value })}
          />
        </div>
      </div>

      <div className="grid md:grid-cols-3 gap-3">
        {branches.map((b) => (
          <div key={b.scenario} className="border border-border p-3">
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">
              {b.scenario}
            </p>
            <p className="text-xs text-foreground leading-relaxed mb-1.5">
              {b.pathImplication}
            </p>
            <p className="text-[11px] text-muted-foreground leading-relaxed">
              {b.marketImplication}
            </p>
          </div>
        ))}
      </div>
      <p className="text-[10px] text-muted-foreground/70 mt-2 leading-relaxed">
        Written before the release and saved on this device. After the print,
        check which branch played out — don&apos;t improvise in the first five
        minutes. <span className="text-foreground">Wait 15 minutes and the
        15-minute close:</span> the first candle is noise. Five links at 80%
        confidence each leave the view at 33%, so name the weakest link. If you
        cannot say what would break it, you do not have a view. Institutional
        forecast ranges are paid data; the pricing field above is yours to
        fill, nothing is invented here.
      </p>
    </div>
  );
}

export default PreTradeSheet;
