// Unit test for the proxy unit-mismatch rule and the sign-only card line.
// Run: bun test src/lib/quant-macro/event-result-note.test.ts
//
// The rule protects the card from a surprise that has no meaning: a FRED
// series can hold an index level while the event quotes a percent change.

/// <reference types="bun-types" />
import { describe, expect, test } from "bun:test";
import {
  buildEventResultNote,
  detectUnitMismatchForStrings as detectUnitMismatch,
  type EventResultInput,
} from "./event-result-note";

describe("detectUnitMismatch", () => {
  test("percent event on an index level is a mismatch", () => {
    // EUR CPI y/y as stored from FRED: an index level, not a percent change.
    expect(
      detectUnitMismatch({
        event: "CPI y/y",
        actual: "104.09",
        forecast: "103.673",
        previous: "104.77",
      })
    ).toBe(true);
  });

  test("a rate event keeps its number", () => {
    // The series and the event both quote a percent rate.
    expect(
      detectUnitMismatch({
        event: "Unemployment Rate",
        actual: "4.0",
        forecast: "4.167",
        previous: "4.1",
      })
    ).toBe(false);
    expect(
      detectUnitMismatch({
        event: "Unemployment Rate",
        actual: "2.4",
        forecast: "2.467",
        previous: "2.4",
      })
    ).toBe(false);
  });

  test("a same-scale event keeps its number", () => {
    // Payroll level on both sides: the event quotes a change but the
    // series holds a level, so the units do not match.
    expect(
      detectUnitMismatch({
        event: "Non-Farm Employment Change",
        actual: "159209",
        forecast: "159042.5",
        previous: "159293",
      })
    ).toBe(true);
  });

  test("a large scale gap between actual and forecast is a mismatch", () => {
    expect(
      detectUnitMismatch({
        event: "Trade Balance",
        actual: "100000",
        forecast: "2",
        previous: "1.5",
      })
    ).toBe(true);
  });

  test("no actual is never a mismatch", () => {
    expect(
      detectUnitMismatch({
        event: "CPI y/y",
        actual: null,
        forecast: "2.1",
        previous: "2.2",
      })
    ).toBe(false);
  });
});

function cardInput(over: Partial<EventResultInput> = {}): EventResultInput {
  return {
    currency: "EUR",
    event: "CPI y/y",
    eventCode: "EUR_CPI_Y_Y",
    releaseTsUtc: "2026-12-17T10:00:00.000Z",
    nowUtc: "2026-12-17T10:35:00.000Z",
    stage: "T+30m",
    lateMinutes: 0,
    actual: "104.09",
    forecast: "103.673",
    previous: "104.77",
    bucket: "proxy",
    unitMismatch: true,
    surprise: 0.42,
    surpriseZ: 1.4,
    priorN: 12,
    moves: [{ pair: "EURUSD", pct: -0.1 }],
    measured: {
      pair: "EURUSD",
      tier: "direction_setter",
      drift1dPct: -0.19,
      drift5dPct: -0.15,
      signConsistency: 0.83,
      n: 12,
      confidence: "high",
      bucket: "proxy",
    },
    blackoutMinutes: 15,
    gateAtRelease: { decision: "BLACKOUT", untilUtc: "2026-12-17T10:15:00.000Z" },
    gateNow: { state: "DIGESTED", reason: "blackout over" },
    ...over,
  };
}

describe("buildEventResultNote sign-only line", () => {
  test("a mismatch prints the sign only, with no size and no z-score", () => {
    const { text, guard } = buildEventResultNote(cardInput());
    expect(text).toContain("Surprise: above forecast. Sign only.");
    expect(text).toContain("No z-score.");
    expect(text).toContain("Unit caution:");
    expect(text).not.toContain("Surprise +0.42");
    expect(text).not.toContain("Proxy caution:");
    expect(text).not.toContain("extended move");
    expect(guard.ok).toBe(true);
  });

  test("a negative mismatch prints below forecast", () => {
    const { text } = buildEventResultNote(
      cardInput({ actual: "337.196", forecast: "337.476", previous: "337.5", surprise: -0.28 })
    );
    expect(text).toContain("Surprise: below forecast. Sign only.");
  });

  test("the same event without a mismatch prints the number", () => {
    const { text } = buildEventResultNote(
      cardInput({
        actual: "2.3",
        forecast: "2.1",
        previous: "2.2",
        unitMismatch: false,
        surprise: -0.07,
        surpriseZ: -0.59,
      })
    );
    expect(text).toContain("Surprise -0.07 (bucket proxy).");
    expect(text).toContain("z -0.59");
    expect(text).toContain("Proxy caution:");
    expect(text).not.toContain("Unit caution:");
  });
});
