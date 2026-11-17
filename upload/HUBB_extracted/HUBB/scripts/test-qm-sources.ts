// Live RSS feed tester for the Quant Mind source catalog.
// Pings every RSS feed in src/lib/quant-mind/sources.ts and reports
// which ones actually return items, which 404, which are Cloudflare-blocked, etc.
//
// Usage:  bun run scripts/test-qm-sources.ts
// Output: console table + JSON file at scripts/qm-sources-test-results.json

import { ALL_SOURCES } from "../src/lib/quant-mind/sources";

interface TestResult {
  name: string;
  category: string;
  rss_feed: string;
  status: "ok" | "error" | "blocked" | "empty";
  http_status: number;
  items_found: number;
  note: string;
  elapsed_ms: number;
}

async function testOne(
  name: string,
  category: string,
  rss_feed: string
): Promise<TestResult> {
  const start = Date.now();
  const result: TestResult = {
    name,
    category,
    rss_feed,
    status: "error",
    http_status: 0,
    items_found: 0,
    note: "",
    elapsed_ms: 0,
  };

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    const res = await fetch(rss_feed, {
      signal: controller.signal,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (compatible; QuantMindSourceTester/1.0; +https://github.com/hubb)",
        Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml, */*",
      },
      redirect: "follow",
    });
    clearTimeout(timeout);
    result.http_status = res.status;
    result.elapsed_ms = Date.now() - start;

    if (res.status === 403 || res.status === 429 || res.status === 503) {
      result.status = "blocked";
      result.note = `HTTP ${res.status} — blocked (Cloudflare/rate-limit)`;
      return result;
    }
    if (!res.ok) {
      result.status = "error";
      result.note = `HTTP ${res.status}`;
      return result;
    }

    const text = await res.text();
    const len = text.length;

    // Crude item count: count <item> or <entry> tags
    const itemMatches = text.match(/<item[\s>]/gi);
    const entryMatches = text.match(/<entry[\s>]/gi);
    const items = (itemMatches?.length ?? 0) + (entryMatches?.length ?? 0);
    result.items_found = items;

    // Detect Cloudflare challenge pages
    if (
      text.includes("cf-browser-verification") ||
      text.includes("cf-challenge") ||
      text.includes("Just a moment") ||
      text.includes("cloudflare")
    ) {
      result.status = "blocked";
      result.note = `Cloudflare challenge page (${len} bytes, ${items} items)`;
      return result;
    }

    if (items === 0) {
      result.status = "empty";
      result.note = `Feed reachable but 0 items (${len} bytes)`;
      return result;
    }

    result.status = "ok";
    result.note = `OK — ${items} items (${len} bytes)`;
    return result;
  } catch (e: any) {
    result.elapsed_ms = Date.now() - start;
    if (e?.name === "AbortError") {
      result.status = "error";
      result.note = "Timeout (12s)";
    } else {
      result.note = `${e?.name || "Error"}: ${e?.message || "unknown"}`;
    }
    return result;
  }
}

async function main() {
  const rssSources = ALL_SOURCES.filter((s) => s.has_rss && s.rss_feed);
  console.log(
    `\nTesting ${rssSources.length} RSS feeds out of ${ALL_SOURCES.length} total sources...\n`
  );

  const results: TestResult[] = [];
  // Run in batches of 6 to be polite
  const BATCH = 6;
  for (let i = 0; i < rssSources.length; i += BATCH) {
    const batch = rssSources.slice(i, i + BATCH);
    const batchResults = await Promise.all(
      batch.map((s) => testOne(s.name, s.category, s.rss_feed!))
    );
    results.push(...batchResults);
    process.stdout.write(
      `  batch ${Math.floor(i / BATCH) + 1}/${Math.ceil(
        rssSources.length / BATCH
      )} done\n`
    );
  }

  // Print table
  console.log("\n=== RESULTS ===\n");
  console.table(
    results.map((r) => ({
      name: r.name.padEnd(40).slice(0, 40),
      category: r.category.padEnd(24).slice(0, 24),
      status: r.status.padEnd(8),
      http: r.http_status,
      items: r.items_found,
      ms: r.elapsed_ms,
      note: r.note.slice(0, 50),
    }))
  );

  const ok = results.filter((r) => r.status === "ok").length;
  const blocked = results.filter((r) => r.status === "blocked").length;
  const empty = results.filter((r) => r.status === "empty").length;
  const error = results.filter((r) => r.status === "error").length;

  console.log(`\n=== SUMMARY ===`);
  console.log(`Total RSS sources tested: ${results.length}`);
  console.log(`  OK (working):     ${ok}`);
  console.log(`  Empty (0 items):  ${empty}`);
  console.log(`  Blocked:          ${blocked}`);
  console.log(`  Error/Timeout:    ${error}`);
  console.log(
    `\nNon-RSS sources (not tested, require HTML scrape): ${
      ALL_SOURCES.length - results.length
    }`
  );

  // Write JSON
  const outPath = new URL("./qm-sources-test-results.json", import.meta.url);
  await Bun.write(
    outPath,
    JSON.stringify(
      {
        tested_at: new Date().toISOString(),
        total_sources: ALL_SOURCES.length,
        rss_sources_tested: results.length,
        summary: { ok, blocked, empty, error },
        results,
      },
      null,
      2
    )
  );
  console.log(`\nResults written to: ${outPath.pathname}\n`);
}

main().catch((e) => {
  console.error("Fatal:", e);
  process.exit(1);
});

