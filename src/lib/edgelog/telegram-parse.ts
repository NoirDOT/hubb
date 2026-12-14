// ─────────────────────────────────────────────────────────────────────────────
// telegram-parse.ts — pure text parsers for the EdgeLog Telegram bot.
//
// Why this file exists: the parsers used to live inside the route handler,
// mixed with database writes. That made them impossible to test without a
// database. They are now pure functions, so `scripts/check-telegram-parse.ts`
// can check every message form on a laptop with no DB and no network.
//
// Supported trade line (order of numbers does not matter as long as the
// keyword comes first):
//   long EURUSD 1.1000 SL 1.0980 TP 1.1050 lots 0.5
//   buy XAUUSD 2300 SL 2295
//   sell USDJPY 150.00 sl 150.20 lots 0.5
//   short GBPUSD entry 1.3200 sl 1.3250 tp 1.3100
//   long EURUSD 1.1000 SL 1.0980 ticket 987654321
//   long EURUSD 1.1000 SL 1.0980 #987654321
//
// The broker ticket is the order number your broker gave the fill. The bot
// uses it as the fingerprint of a real trade.
// ─────────────────────────────────────────────────────────────────────────────

export interface TradeCommand {
  symbol: string;
  direction: "buy" | "sell";
  entry: number;
  sl: number | null;
  tp: number | null;
  lots: number;
  /** False when the message gave no size. The caller may warn about it. */
  lotsGiven: boolean;
  /** Broker order number. Null when the line gave none. */
  brokerTicket: number | null;
  /** One-line reason (post 3). Null when the line gave none; the route holds the trade then. */
  reason: string | null;
  /** Auction state (post 5). Null when the line did not mark one. */
  auctionState: AuctionState | null;
}

export type AuctionState = "acceptance" | "rejection" | "balance";

export interface ProcessCommand {
  instrument: string;
  thoughts: string;
  emotion: string | null;
}

export interface CloseCommand {
  ticket: number;
  exit: number;
}

export interface VerifyCommand {
  ticket: number;
  brokerTicket: number;
}

export interface ReadyCommand {
  sleep: number;
  stress: number;
  clarity: number;
}

/** A free-text note tied to one trade ticket (during the trade, or after it). */
export interface TicketNoteCommand {
  ticket: number;
  body: string;
}

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

const NUMBER = /^-?\d+(\.\d+)?$/;

const EMOTIONS = ["calm", "focused", "fomo", "revenge", "fear", "greed", "bored", "tilt", "anxious"];

/** Split a message into tokens and drop the noise characters traders type. */
export function tokenize(text: string): string[] {
  return text
    .replace(/[,@]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

/** "eur/usd" → "EURUSD", so the bot and the import give the same symbol. */
export function normalizeSymbol(raw: string): string {
  return raw.toUpperCase().replace(/[/\- ]/g, "").replace(/=X$|=F$/, "");
}

export function parseTradeCommand(text: string): ParseResult<TradeCommand> {
  const tokens = tokenize(text);
  const head = (tokens[0] ?? "").toLowerCase();

  if (head !== "long" && head !== "short" && head !== "buy" && head !== "sell") {
    return { ok: false, error: "Start the line with long, short, buy or sell." };
  }
  const direction: "buy" | "sell" = head === "long" || head === "buy" ? "buy" : "sell";

  const symbolRaw = tokens[1];
  if (!symbolRaw) {
    return { ok: false, error: "No symbol. Example: long EURUSD 1.1000 SL 1.0980" };
  }
  const symbol = normalizeSymbol(symbolRaw);
  if (!/^[A-Z0-9.]{3,12}$/.test(symbol)) {
    return { ok: false, error: `"${symbolRaw}" does not look like a symbol.` };
  }

  let entry: number | null = null;
  let sl: number | null = null;
  let tp: number | null = null;
  let lots: number | null = null;
  let lotsGiven = false;
  let brokerTicket: number | null = null;
  let reason: string | null = null;
  let auctionState: AuctionState | null = null;

  for (let i = 2; i < tokens.length; i++) {
    const tok = tokens[i].toLowerCase();
    const next = tokens[i + 1];
    const nextIsNumber = next != null && NUMBER.test(next);

    // Broker order number: "ticket 987654321" or "#987654321".
    if (tok === "ticket" || tok === "order" || tok === "ref" || tok === "deal") {
      if (nextIsNumber) { brokerTicket = parseInt(next, 10); i++; }
      continue;
    }
    if (/^#\d+$/.test(tok)) {
      brokerTicket = parseInt(tok.slice(1), 10);
      continue;
    }

    if (tok === "sl" || tok === "stop" || tok === "stop loss") {
      if (nextIsNumber) { sl = parseFloat(next); i++; }
      continue;
    }
    if (tok === "tp" || tok === "target" || tok === "take profit") {
      if (nextIsNumber) { tp = parseFloat(next); i++; }
      continue;
    }
    if (tok === "lots" || tok === "lot" || tok === "size") {
      if (nextIsNumber) { lots = parseFloat(next); lotsGiven = true; i++; }
      continue;
    }
    if (tok === "entry" || tok === "at") {
      if (nextIsNumber) { entry = parseFloat(next); i++; }
      continue;
    }
    // Reason (post 3): "why rates down, dollar soft" — the rest of the line
    // is the reason, so it must come last on the line.
    if (tok === "why" || tok === "reason") {
      const rest = tokens.slice(i + 1).join(" ").trim();
      if (rest) reason = rest.slice(0, 300);
      break;
    }
    // Auction state (post 5): "state acceptance" or the bare word.
    if (tok === "state" || tok === "auction") {
      const v = (next ?? "").toLowerCase();
      if (v === "acceptance" || v === "accepted") { auctionState = "acceptance"; i++; }
      else if (v === "rejection" || v === "rejected") { auctionState = "rejection"; i++; }
      else if (v === "balance") { auctionState = "balance"; i++; }
      continue;
    }
    if (tok === "acceptance" || tok === "accepted") { auctionState = "acceptance"; continue; }
    if (tok === "rejection" || tok === "rejected") { auctionState = "rejection"; continue; }
    if (tok === "balance") { auctionState = "balance"; continue; }
    if (NUMBER.test(tok) && entry == null) {
      entry = parseFloat(tok);
    }
  }

  if (entry == null || !isFinite(entry)) {
    return { ok: false, error: "No entry price. Example: long EURUSD 1.1000 SL 1.0980" };
  }

  // A broker ticket is a whole number with at least 4 digits. A short number
  // is most likely a slip, so the bot says so instead of storing a bad check.
  if (brokerTicket != null && (!isFinite(brokerTicket) || brokerTicket < 1000)) {
    return {
      ok: false,
      error: `Broker ticket "${brokerTicket}" is too short. Use the order number from the broker, e.g. ticket 987654321.`,
    };
  }

  return {
    ok: true,
    value: { symbol, direction, entry, sl, tp, lots: lots ?? 1, lotsGiven, brokerTicket, reason, auctionState },
  };
}

export function parseProcessCommand(text: string): ParseResult<ProcessCommand> {
  const tokens = tokenize(text);
  const head = (tokens[0] ?? "").toLowerCase();
  if (head !== "pre" && head !== "journal") {
    return { ok: false, error: 'Start with "pre" or "journal".' };
  }

  const symbolRaw = tokens[1];
  if (!symbolRaw) {
    return { ok: false, error: "Format: pre EURUSD calm London sweep of Asia low" };
  }
  const instrument = normalizeSymbol(symbolRaw);

  // The thought is the rest of the message, minus the symbol.
  const rest = text.trim().split(/\s+/).slice(2).join(" ").trim();
  if (!rest) {
    return { ok: false, error: "Add the thought after the symbol." };
  }

  const lower = rest.toLowerCase();
  const emotion = EMOTIONS.find((e) => new RegExp(`\\b${e}\\b`).test(lower)) ?? null;

  return { ok: true, value: { instrument, thoughts: rest, emotion } };
}

// Shared shape for "note <ticket> <text>" and "after <ticket> <text>".
// The ticket must come first and be a whole number. The body is the rest of
// the message as typed, so punctuation and line breaks stay as the trader
// wrote them.
function parseTicketText(text: string, heads: string[]): ParseResult<TicketNoteCommand> {
  const tokens = tokenize(text);
  const head = (tokens[0] ?? "").toLowerCase();
  if (!heads.includes(head)) {
    return { ok: false, error: `Start with "${heads[0]}".` };
  }

  const ticketRaw = tokens[1];
  if (!ticketRaw || !/^\d+$/.test(ticketRaw)) {
    return {
      ok: false,
      error: `Put the ticket first. Example: ${heads[0]} 123456789 price stalled at the Asia low`,
    };
  }
  const ticket = parseInt(ticketRaw, 10);

  const body = text.trim().split(/\s+/).slice(2).join(" ").trim();
  if (!body) {
    return { ok: false, error: `Add the text after the ticket. Example: ${heads[0]} ${ticket} text` };
  }

  return { ok: true, value: { ticket, body } };
}

/** "note 123456789 price stalled, I moved nothing" — a note while the trade runs. */
export function parseNoteCommand(text: string): ParseResult<TicketNoteCommand> {
  return parseTicketText(text, ["note", "during"]);
}

/** "after 123456789 I cut it early, no reason" — the review once it is closed. */
export function parseReviewCommand(text: string): ParseResult<TicketNoteCommand> {
  return parseTicketText(text, ["after", "review", "post"]);
}

/** "close 123456 1.0950" → ticket 123456, exit 1.0950 */
export function parseCloseCommand(text: string): ParseResult<CloseCommand> {
  const tokens = tokenize(text);
  const numbers = tokens.slice(1).filter((t) => NUMBER.test(t));
  if (numbers.length < 2) {
    return { ok: false, error: "Format: close <ticket> <exit price>" };
  }
  const ticket = parseInt(numbers[0], 10);
  const exit = parseFloat(numbers[1]);
  if (!isFinite(ticket) || !isFinite(exit)) {
    return { ok: false, error: "Ticket and exit price must be numbers." };
  }
  return { ok: true, value: { ticket, exit } };
}

/** "verify 123456789 987654321" — attach the broker ticket to a journal trade. */
export function parseVerifyCommand(text: string): ParseResult<VerifyCommand> {
  const tokens = tokenize(text);
  const numbers = tokens.slice(1).filter((t) => /^\d+$/.test(t));
  if (numbers.length < 2) {
    return { ok: false, error: "Format: verify <journal ticket> <broker ticket>" };
  }
  const ticket = parseInt(numbers[0], 10);
  const brokerTicket = parseInt(numbers[1], 10);
  if (brokerTicket < 1000) {
    return {
      ok: false,
      error: "Broker ticket is too short. Use the order number from the broker.",
    };
  }
  return { ok: true, value: { ticket, brokerTicket } };
}

/**
 * "ready 4 2 5" — sleep, stress, clarity, each 1 (bad) to 5 (good).
 * Stress runs the other way: 1 is calm, 5 is most stress. The score below
 * flips it, so a high score always means ready to trade.
 */
export function parseReadyCommand(text: string): ParseResult<ReadyCommand> {
  const tokens = tokenize(text);
  const nums = tokens.slice(1).filter((t) => NUMBER.test(t)).map(Number);
  if (nums.length < 3) {
    return { ok: false, error: "Format: ready <sleep 1-5> <stress 1-5> <clarity 1-5>" };
  }
  const [sleep, stress, clarity] = nums;
  for (const n of [sleep, stress, clarity]) {
    if (!Number.isInteger(n) || n < 1 || n > 5) {
      return { ok: false, error: "Give three whole numbers from 1 to 5. Example: ready 4 2 5" };
    }
  }
  return { ok: true, value: { sleep, stress, clarity } };
}

export function readyScore(sleep: number, stress: number, clarity: number): number {
  const calm = 6 - stress;
  return Math.round(((sleep + calm + clarity) / 15) * 5);
}
