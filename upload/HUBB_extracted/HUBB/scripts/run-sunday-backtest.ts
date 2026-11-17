// ─── Weekly Sunday backtest runner ────────────────────────────────────────
//
// Runs the full Quant Macro backtest pipeline in the correct order:
//   1. POST /api/quant-macro/run-macro  — refreshes macro data, regime, best pairs
//   2. POST /api/quant-macro/run-edge   — feature edge backtest across majors
//   3. POST /api/quant-macro/run-combo  — feature combination backtest
//
// Each step waits for the previous to complete (combo depends on edge results
// being in the DB). Each call has a 5-minute timeout — backtests can take a
// few minutes when running across all major pairs.
//
// Usage:
//   bun run scripts/run-sunday-backtest.ts
//
// Exit codes: 0 on success, 1 on any failure (so GitHub Actions / cron
// schedulers can detect breakage and alert).
//
// The schedule is owned by .github/workflows/backtest-weekly.yml — every
// Sunday at 06:00 UTC. Locally, run this script manually or wire it into a
// Windows Task Scheduler / crontab entry (see README → Weekly Backtest
// Schedule).

const BASE_URL = process.env.BACKTEST_BASE_URL || "http://localhost:3000";
const STEP_TIMEOUT_MS = 5 * 60 * 1000; // 5 min per call
const POLL_INTERVAL_MS = 1_000;

interface StepResult {
  ok: boolean;
  status: number;
  body: unknown;
  durationMs: number;
  error?: string;
}

function ts(): string {
  return new Date().toISOString();
}

function log(msg: string) {
  // Single-line per event so GitHub Actions log view is parseable.
  console.log(`[${ts()}] ${msg}`);
}

function logErr(msg: string) {
  console.error(`[${ts()}] ❌ ${msg}`);
}

async function postWithTimeout(
  path: string,
  timeoutMs: number
): Promise<StepResult> {
  const url = `${BASE_URL}${path}`;
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    log(`POST ${url}`);
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      signal: controller.signal,
    });
    clearTimeout(timer);
    const durationMs = Date.now() - startedAt;

    let body: unknown = null;
    const text = await res.text();
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = { _raw: text };
    }

    if (!res.ok) {
      const errMsg =
        (body as { error?: string } | null)?.error ||
        `HTTP ${res.status} ${res.statusText}`;
      logErr(`${path} → ${res.status} ${res.statusText} — ${errMsg}`);
      return {
        ok: false,
        status: res.status,
        body,
        durationMs,
        error: errMsg,
      };
    }

    const okFlag = (body as { ok?: boolean } | null)?.ok !== false;
    log(
      `${path} → ${res.status} OK in ${durationMs}ms` +
        (okFlag ? "" : " (ok=false in body)")
    );
    return { ok: okFlag, status: res.status, body, durationMs };
  } catch (e: any) {
    clearTimeout(timer);
    const durationMs = Date.now() - startedAt;
    const aborted = e?.name === "AbortError";
    const errMsg = aborted
      ? `timed out after ${timeoutMs}ms`
      : `${e?.name || "Error"}: ${e?.message || e}`;
    logErr(`${path} → ${aborted ? "TIMEOUT" : "NETWORK"} — ${errMsg}`);
    return {
      ok: false,
      status: 0,
      body: null,
      durationMs,
      error: errMsg,
    };
  }
}

async function waitForDevServer(maxWaitMs = 60_000): Promise<boolean> {
  // Cheap readiness probe — keeps the script from firing requests at a dev
  // server that's still compiling. Used by the GitHub Action after it starts
  // `bun run dev` in the background.
  const startedAt = Date.now();
  while (Date.now() - startedAt < maxWaitMs) {
    try {
      const res = await fetch(`${BASE_URL}/api/health`, { method: "GET" });
      // 200 or 404 are both fine — 404 just means there's no /api/health
      // route but the server is responding.
      if (res.status < 500) {
        log(`Dev server ready (HTTP ${res.status} on /api/health).`);
        return true;
      }
    } catch {
      // server not up yet — keep polling
    }
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
  }
  logErr(`Dev server didn't become ready within ${maxWaitMs}ms.`);
  return false;
}

function summarize(path: string, body: unknown): string {
  if (!body || typeof body !== "object") return "";
  const b = body as Record<string, unknown>;
  switch (path) {
    case "/api/quant-macro/run-macro": {
      const regime = b.regime as string | undefined;
      return `regime=${regime ?? "?"}`;
    }
    case "/api/quant-macro/run-edge": {
      const engine = b.engine as string | undefined;
      const total = b.totalTests as number | undefined;
      const edges = b.edgeCount as number | undefined;
      return `engine=${engine ?? "?"} tests=${total ?? "?"} edges=${edges ?? "?"}`;
    }
    case "/api/quant-macro/run-combo": {
      const engine = b.engine as string | undefined;
      const total = b.totalCombos as number | undefined;
      const confirmed = b.confirmedEdges as number | undefined;
      const rate = b.improvementRate as number | undefined;
      return (
        `engine=${engine ?? "?"} combos=${total ?? "?"} ` +
        `confirmed=${confirmed ?? "?"} rate=${rate != null ? `${(rate * 100).toFixed(1)}%` : "?"}`
      );
    }
    default:
      return "";
  }
}

(async () => {
  log("═══ Sunday Backtest Run ═══");
  log(`BASE_URL = ${BASE_URL}`);
  log(`STEP_TIMEOUT = ${STEP_TIMEOUT_MS}ms`);

  // ── Optional readiness probe ──────────────────────────────────────────
  // If the script is being run from cold (e.g. GitHub Action that just
  // started `bun run dev` in the background), poll until the server is up.
  if (process.env.WAIT_FOR_SERVER === "1") {
    const ok = await waitForDevServer(60_000);
    if (!ok) {
      logErr("Aborting — dev server never became ready.");
      process.exit(1);
    }
  }

  const totalStartedAt = Date.now();
  const failures: string[] = [];

  // ─── Step 1: Macro pipeline ───────────────────────────────────────────
  const macro = await postWithTimeout(
    "/api/quant-macro/run-macro",
    STEP_TIMEOUT_MS
  );
  if (!macro.ok) {
    failures.push("run-macro");
  } else {
    log(`  → ${summarize("/api/quant-macro/run-macro", macro.body)}`);
  }

  // ─── Step 2: Feature Edge backtest ─────────────────────────────────────
  // Edge depends on macro results being fresh, but the route will still run
  // with the previous macro snapshot if macro failed. We only skip edge if
  // macro returned a hard 500.
  if (!macro.ok) {
    log("Skipping run-edge — macro step failed.");
    failures.push("run-edge (skipped)");
  } else {
    const edge = await postWithTimeout(
      "/api/quant-macro/run-edge",
      STEP_TIMEOUT_MS
    );
    if (!edge.ok) {
      failures.push("run-edge");
    } else {
      log(`  → ${summarize("/api/quant-macro/run-edge", edge.body)}`);
    }

    // ─── Step 3: Feature Combo backtest ─────────────────────────────────
    // Combo requires edge results in the DB. If edge failed or returned 400
    // (no edge results), skip combo.
    if (!edge.ok) {
      log("Skipping run-combo — edge step failed.");
      failures.push("run-combo (skipped)");
    } else {
      const combo = await postWithTimeout(
        "/api/quant-macro/run-combo",
        STEP_TIMEOUT_MS
      );
      if (!combo.ok) {
        failures.push("run-combo");
      } else {
        log(`  → ${summarize("/api/quant-macro/run-combo", combo.body)}`);
      }
    }
  }

  const totalMs = Date.now() - totalStartedAt;
  log("═══ Summary ═══");
  log(`Total wall time: ${(totalMs / 1000).toFixed(1)}s`);

  if (failures.length > 0) {
    logErr(`Failures: ${failures.join(", ")}`);
    process.exit(1);
  } else {
    log("✅ All backtest steps completed successfully.");
    process.exit(0);
  }
})();
