// ─────────────────────────────────────────────────────────────────────────────
// trade-fingerprint.ts — the proof that a trade is real.
//
// The trader's rule: a trade counts against an idea only when it was really
// taken. The bot cannot read the broker, so it asks for the one number only
// the broker can give: the order ticket of the fill.
//
// The broker ticket plus the symbol make the fingerprint. Two consequences:
//   • A line without a broker ticket can be saved, but it gets no playbook
//     (no idea), so it never feeds the idea's live stats.
//   • The same broker ticket cannot be logged twice. One real fill, one entry.
//
// The fingerprint is a short hash, not the raw number, so the journal does not
// carry a second copy of the broker's reference.
// ─────────────────────────────────────────────────────────────────────────────

import { createHash } from "crypto";

/** Shortest broker ticket the bot accepts. Shorter is most likely a slip. */
export const MIN_BROKER_TICKET = 1000;

/** True when the number can be a broker order ticket. */
export function isBrokerTicket(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= MIN_BROKER_TICKET
  );
}

/**
 * Stable 16-character hash for one real fill. The same broker ticket on the
 * same symbol always gives the same fingerprint, so a repeat is caught.
 */
export function tradeFingerprint(input: {
  brokerTicket: number;
  symbol: string;
}): string {
  const key = `${input.brokerTicket}|${input.symbol.toUpperCase()}`;
  return createHash("sha256").update(key).digest("hex").slice(0, 16);
}
