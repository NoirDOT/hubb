// Check the bot's news guard against the real calendar feed.
// Run: npx tsx scripts/check-news-live.ts
import { liveCalendarEvents } from "../src/lib/edgelog/news-calendar";
import { newsNear, newsLines, newsSourceLine } from "../src/lib/edgelog/news-guard";

async function main() {
  const { events, status } = await liveCalendarEvents();
  console.log("source:", status.note);
  console.log("live:", status.live, "events:", events.length);

  const high = events.filter((e) => /^(high|medium)$/i.test(e.impact));
  console.log("high+medium:", high.length);
  console.log("first 3:", high.slice(0, 3).map((e) => `${e.currency} ${e.impact} ${e.event} @ ${e.date}`));

  // Take the first high-impact event and stand 10 minutes before it.
  const sample = high.find((e) => /^(high)$/i.test(e.impact)) ?? high[0];
  if (!sample) {
    console.log("no high event in the feed this week — cannot test the window");
    return;
  }
  const at = new Date(new Date(sample.date).getTime() - 10 * 60000);
  // A pair that carries the event's currency, so the match is real.
  const symbol =
    sample.currency === "USD" ? "EURUSD" : `${sample.currency}USD`;

  const near = await newsNear(symbol, at, 30);
  console.log(`\nnear ${symbol} at ${at.toISOString()} →`, near);

  const far = await newsNear(symbol, new Date(new Date(sample.date).getTime() + 60 * 60000), 30);
  console.log("one hour later →", far.length, "events");

  console.log("\nreply lines:");
  console.log(newsLines(near).join("\n"));
  console.log("\nsource line:", newsSourceLine());
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
