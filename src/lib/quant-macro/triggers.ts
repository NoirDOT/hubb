// ─── Phase 3: intraday trigger checks ────────────────────────────────────────
//
// Free-data triggers on VIX, DXY, gold, oil, 10Y yield or a high-impact tagged
// headline. A trigger sends a Discord alert and logs it in QmAlert. Cooldown:
// one alert per trigger kind per 2 hours.
//
// The alert says what changed. It does not place trades, and headlines change
// the gate and the alert only.

import { getPriceBars } from "./price-bars";
import { getRecentHeadlines } from "./headline-store";
import { sendAlert, alertAlreadySent } from "./alert-delivery";

export interface TriggerContext {
  vix: { last: number; prevClose: number; fiveDaysAgo: number } | null;
  dxyPct1d: number | null;
  goldPct1d: number | null;
  oilPct1d: number | null;
  tnxBps1d: number | null;
  highImpactHeadline: { source: string; title: string; firstSeenAt: Date } | null;
}

export interface Trigger {
  kind: string;
  message: string;
  ref: Record<string, unknown>;
}

/** Pure threshold check. Thresholds are documented next to each line. */
export function evaluateTriggers(ctx: TriggerContext): Trigger[] {
  const out: Trigger[] = [];

  if (ctx.vix) {
    const jump = ctx.vix.last - ctx.vix.prevClose;
    const jump5 = ctx.vix.last - ctx.vix.fiveDaysAgo;
    if (jump >= 3 || jump5 >= 6 || (ctx.vix.last >= 25 && jump >= 1.5)) {
      out.push({
        kind: "vix_jump",
        message: `VIX trigger: ${ctx.vix.last.toFixed(1)} (was ${ctx.vix.prevClose.toFixed(1)} yesterday, +${jump.toFixed(1)} pts). Risk-off check due.`,
        ref: ctx.vix,
      });
    }
  }
  if (ctx.dxyPct1d != null && Math.abs(ctx.dxyPct1d) >= 0.6) {
    out.push({
      kind: "dxy_move",
      message: `Dollar trigger: DXY ${ctx.dxyPct1d > 0 ? "+" : ""}${ctx.dxyPct1d.toFixed(2)}% in a day (threshold 0.6%). Check USD pairs.`,
      ref: { dxyPct1d: ctx.dxyPct1d },
    });
  }
  if (ctx.goldPct1d != null && Math.abs(ctx.goldPct1d) >= 2) {
    out.push({
      kind: "gold_move",
      message: `Gold trigger: ${ctx.goldPct1d > 0 ? "+" : ""}${ctx.goldPct1d.toFixed(2)}% in a day (threshold 2%).`,
      ref: { goldPct1d: ctx.goldPct1d },
    });
  }
  if (ctx.oilPct1d != null && Math.abs(ctx.oilPct1d) >= 2) {
    out.push({
      kind: "oil_move",
      message: `Oil trigger: ${ctx.oilPct1d > 0 ? "+" : ""}${ctx.oilPct1d.toFixed(2)}% in a day (threshold 2%).`,
      ref: { oilPct1d: ctx.oilPct1d },
    });
  }
  if (ctx.tnxBps1d != null && Math.abs(ctx.tnxBps1d) >= 10) {
    out.push({
      kind: "tnx_move",
      message: `10Y yield trigger: ${ctx.tnxBps1d > 0 ? "+" : ""}${ctx.tnxBps1d.toFixed(0)} bp in a day (threshold 10 bp).`,
      ref: { tnxBps1d: ctx.tnxBps1d },
    });
  }
  if (ctx.highImpactHeadline) {
    out.push({
      kind: "headline_high",
      message: `High-impact headline (${ctx.highImpactHeadline.source}): ${ctx.highImpactHeadline.title.slice(0, 180)}`,
      ref: { title: ctx.highImpactHeadline.title, source: ctx.highImpactHeadline.source },
    });
  }
  return out;
}

function pctChange(closes: number[], back: number): number | null {
  if (closes.length <= back) return null;
  const last = closes[closes.length - 1];
  const prev = closes[closes.length - 1 - back];
  if (!(prev > 0) || !Number.isFinite(last)) return null;
  return Math.round((last / prev - 1) * 10000) / 100;
}

/** Read daily bars and recent headlines, then fire due triggers. */
export async function runTriggerCheck(): Promise<{ triggers: Trigger[]; sent: number }> {
  const since = new Date(Date.now() - 15 * 86400000);
  const [vixBars, dxyBars, goldBars, oilBars, tnxBars] = await Promise.all([
    getPriceBars("^VIX", "1d", since, undefined, 20),
    getPriceBars("DX-Y.NYB", "1d", since, undefined, 20),
    getPriceBars("GC=F", "1d", since, undefined, 20),
    getPriceBars("CL=F", "1d", since, undefined, 20),
    getPriceBars("^TNX", "1d", since, undefined, 20),
  ]);

  const vix =
    vixBars.length >= 6
      ? {
          last: vixBars[vixBars.length - 1].close,
          prevClose: vixBars[vixBars.length - 2].close,
          fiveDaysAgo: vixBars[vixBars.length - 6].close,
        }
      : null;

  const tnxC = tnxBars.map((b) => b.close);
  const tnxBps1d =
    tnxC.length >= 2
      ? Math.round((tnxC[tnxC.length - 1] - tnxC[tnxC.length - 2]) * 100)
      : null;

  // High-impact headline first seen inside the last 30 minutes.
  const headlines = await getRecentHeadlines(60);
  const cutoff = Date.now() - 30 * 60 * 1000;
  let highImpactHeadline: TriggerContext["highImpactHeadline"] = null;
  for (const h of headlines) {
    if (h.firstSeenAt.getTime() < cutoff) continue;
    try {
      const tags = h.tagsJson ? JSON.parse(h.tagsJson) : null;
      if (tags?.impact === "high") {
        highImpactHeadline = { source: h.source, title: h.title, firstSeenAt: h.firstSeenAt };
        break;
      }
    } catch {
      /* ignore bad tags */
    }
  }

  const ctx: TriggerContext = {
    vix,
    dxyPct1d: pctChange(dxyBars.map((b) => b.close), 1),
    goldPct1d: pctChange(goldBars.map((b) => b.close), 1),
    oilPct1d: pctChange(oilBars.map((b) => b.close), 1),
    tnxBps1d,
    highImpactHeadline,
  };

  const triggers = evaluateTriggers(ctx);
  let sent = 0;
  for (const t of triggers) {
    const kind = `trigger:${t.kind}`;
    if (await alertAlreadySent(kind, 2 * 3600 * 1000)) continue;
    const res = await sendAlert({
      kind,
      title: `Macro trigger: ${t.kind}`,
      message: `${t.message}\nCooldown: one ${t.kind} alert per 2 hours. This is context, not a trade.`,
      ref: t.ref,
    });
    if (res.sent) sent++;
  }
  return { triggers, sent };
}
