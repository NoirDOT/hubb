import { db } from "@/lib/db";
import { getMacroSnapshot, getMacroSnapshotHistory } from "./persist";
import { buildGuidedThesis, type GuidedThesis } from "./guided-thesis";
import { getRiskLimits } from "@/lib/edgelog/risk-settings";
import { pushToChannels, type ChannelField } from "@/lib/edgelog/channels";
import { fetchCalendar } from "./calendar";
import bundledSnapshot from "@/data/macro_last_live.json";

/**
 * Shared guided-brief composition used by the morning cron, the afternoon
 * recheck cron, and (for events/changes) the Guided page API. One thesis
 * builder, one persistence rule (first-write-wins per UTC day, marked
 * _cronCreated so a manual Save can still replace it), one field layout.
 */

export function todayKeyUTC(): string {
  return new Date().toISOString().slice(0, 10);
}

export async function loadBriefSnapshot(): Promise<Record<string, any> | null> {
  const fromDb = (await getMacroSnapshot().catch(() => null)) as Record<string, any> | null;
  if (fromDb) return fromDb;
  const bundled = bundledSnapshot as { timestamp?: string } | null;
  return bundled && typeof bundled.timestamp === "string"
    ? { ...bundled, _source: "snapshot" }
    : null;
}

export async function persistTodayCall(thesis: GuidedThesis): Promise<void> {
  try {
    const key = todayKeyUTC();
    const existing = await db.guidedMacroCall.findUnique({ where: { dateKey: key } }).catch(() => null);
    if (existing) return;
    await db.guidedMacroCall.create({
      data: {
        dateKey: key,
        decision: thesis.decision,
        pair: thesis.card?.pair ?? thesis.candidatePair?.replace(/^(Long|Short)\s+/, "") ?? null,
        direction: thesis.card?.direction ?? thesis.candidateDirection ?? null,
        confidence: thesis.confidence,
        entry: thesis.card?.trigger ?? null,
        stop: thesis.card?.stop ?? null,
        target: thesis.card?.target ?? null,
        riskReward: thesis.card?.riskReward ?? null,
        thesisJson: JSON.stringify({ ...thesis, _cronCreated: true }),
      },
    });
  } catch (e: unknown) {
    console.warn("[guided-brief] persistTodayCall failed:", e instanceof Error ? e.message : e);
  }
}

export interface BriefEvent {
  time: string;
  currency: string;
  event: string;
  importance: string;
  forecast: string;
  previous: string;
  actual: string;
}

/** Today's high/medium releases from the snapshot calendar, with printed
 *  actuals merged in from the live ForexFactory feed when available. */
export async function todaysEventsWithActuals(snapshot: Record<string, any>): Promise<BriefEvent[]> {
  const today = todayKeyUTC();
  const cal: any[] = Array.isArray(snapshot?.calendar) ? snapshot.calendar : [];
  const events: BriefEvent[] = cal
    .filter((e) => String(e?.date ?? "").slice(0, 10) === today && (e?.importance === "high" || e?.importance === "medium"))
    .map((e) => ({
      time: String(e.time ?? ""),
      currency: String(e.currency ?? ""),
      event: String(e.event ?? ""),
      importance: String(e.importance ?? ""),
      forecast: String(e.forecast ?? ""),
      previous: String(e.previous ?? ""),
      actual: String(e.actual ?? ""),
    }))
    .sort((a, b) => a.time.localeCompare(b.time));

  try {
    const live = await fetchCalendar();
    if (live.length > 0) {
      const byKey = new Map(live.map((e) => [`${e.date}|${e.currency}|${e.event}`, e]));
      for (const ev of events) {
        const hit = byKey.get(`${today}|${ev.currency}|${ev.event}`) as any;
        if (hit && String(hit.actual ?? "").trim()) ev.actual = String(hit.actual);
      }
    }
  } catch {
    // Live merge is best-effort — snapshot forecasts still shown.
  }
  return events;
}

/** Biggest snapshot-to-snapshot moves (regime flip + largest composite delta). */
export async function snapshotChangeParts(snapshot: Record<string, any>): Promise<string[]> {
  try {
    const hist = await getMacroSnapshotHistory(5, true);
    const curMs = new Date(String(snapshot?.timestamp ?? "").replace(" ", "T").replace(" UTC", "Z")).getTime();
    const prev = Number.isFinite(curMs)
      ? hist.find((h) => h.generatedAt.getTime() < curMs)
      : hist[1];
    if (!prev?.payload) return [];
    const parts: string[] = [];
    const cr = snapshot?.regime?.regime_label;
    const pr = (prev.payload as any)?.regime?.regime_label;
    if (cr && pr && cr !== pr) parts.push(`Regime ${pr} → ${cr}`);
    let best: { ccy: string; d: number; from: number; to: number } | null = null;
    for (const ccy of ["USD", "EUR", "GBP", "JPY", "AUD", "CAD", "NZD", "CHF"]) {
      const cv = Number(snapshot?.composite?.[ccy]);
      const pv = Number((prev.payload as any)?.composite?.[ccy]);
      if (Number.isFinite(cv) && Number.isFinite(pv) && Math.abs(cv - pv) >= 0.15 && (!best || Math.abs(cv - pv) > best.d)) {
        best = { ccy, d: Math.abs(cv - pv), from: pv, to: cv };
      }
    }
    if (best) parts.push(`${best.ccy} score ${best.from.toFixed(2)} → ${best.to.toFixed(2)}`);
    return parts;
  } catch {
    return [];
  }
}

export async function buildBriefFields(
  thesis: GuidedThesis,
  snapshot: Record<string, any>,
  opts?: { changedParts?: string[] },
): Promise<ChannelField[]> {
  const fields: ChannelField[] = [];
  if (thesis.card) {
    fields.push(
      { name: "🎯 Trigger", value: String(thesis.card.trigger), inline: true },
      { name: "🛑 Stop", value: String(thesis.card.stop), inline: true },
      { name: "🏁 Target", value: `${thesis.card.target} · ${thesis.card.riskReward}R`, inline: true },
      {
        name: "💰 Size",
        value: `$${thesis.card.size.riskUsd.toFixed(2)} · ${thesis.card.size.riskPct}%${thesis.card.size.lots != null ? ` · ${thesis.card.size.lots} lots` : ""}`,
      },
      { name: "❌ Wrong if", value: thesis.card.invalidation },
    );
  }
  const failedGates = thesis.gates.filter((g) => !g.passed).map((g) => g.label);
  if (failedGates.length > 0) {
    fields.push({
      name: thesis.card ? "⚠️ Gates failing" : "⛔ Blocked by",
      value: failedGates.join(", "),
    });
  }

  const evs = await todaysEventsWithActuals(snapshot);
  if (evs.length > 0) {
    fields.push({
      name: "📅 Today (UTC)",
      value: evs
        .slice(0, 3)
        .map((e) => `${e.time} ${e.currency} ${e.event}${e.actual ? ` → ${e.actual}` : ""}`.trim())
        .join("\n"),
    });
  }

  // Why this call: the strongest reasons, so the message stands alone.
  const reasons = thesis.confidenceReasons.slice(0, 3);
  if (reasons.length > 0) {
    fields.push({ name: "🧠 Why", value: reasons.join("\n") });
  }

  const changedParts = opts?.changedParts ?? (await snapshotChangeParts(snapshot));
  if (changedParts.length > 0) {
    fields.push({ name: "🔄 Changed", value: changedParts.join(" · ") });
  }
  return fields;
}

export async function sendGuidedBrief(
  opts?: { title?: string; changedParts?: string[] },
): Promise<{ thesis: GuidedThesis; sent: string[] } | { error: string }> {
  const snapshot = await loadBriefSnapshot();
  if (!snapshot) return { error: "No macro snapshot available — run the refresh pipeline first" };
  const limits = await getRiskLimits();
  const thesis = buildGuidedThesis(
    snapshot as any,
    { equity: limits.equity, riskPct: limits.perTradePct, riskUsd: limits.perTradeAmount },
    new Date(),
  );
  await persistTodayCall(thesis);
  const fields = await buildBriefFields(thesis, snapshot, opts);
  const site = process.env.NEXTAUTH_URL;
  // Self-contained brief: the decision, the one-liner and the levels are all
  // in the message. The site link is a footer for extra detail, never the
  // only way to read the call.
  const decisionLabel = thesis.decision === "guided_trade" ? "✅ TRADE" : "⏸️ STAND ASIDE";
  const sent = await pushToChannels(
    {
      title: opts?.title ?? `Guided brief · ${decisionLabel} · ${thesis.confidence}`,
      message: `${thesis.headline}\n\n${thesis.plainSummary}`,
      severity: thesis.decision === "guided_trade" ? "medium" : "low",
      // No emoji prefix: the decision label in the title already carries one.
      fields: fields.length > 0 ? fields : undefined,
      linkUrl: site ? `${site}/?project=quantmacro&section=guided` : undefined,
      linkLabel: "Full detail on the site →",
    },
    "macro"
  );
  return { thesis, sent };
}
