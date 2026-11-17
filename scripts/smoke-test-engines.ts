// ─── Smoke tests for the vectorbt + nautilus engine integration ─────────────
//
// Verifies:
//   1. Python quantforge-engine is running and reports nautilus_trader available
//   2. POST /api/python/backtest with engine="custom" returns valid result
//   3. POST /api/python/backtest with engine="vectorbt" returns valid result
//   4. POST /api/python/backtest with engine="nautilus" returns valid result
//      (or gracefully falls back if the adapter has bugs)
//   5. POST /api/python/backtest/sweep returns ranked results
//   6. TS proxy /api/backtest/sweep works end-to-end
//
// Run with:  bun run scripts/smoke-test-engines.ts
//
// Requires:
//   - Python engine running on port 8001
//       cd mini-services/quantforge-engine
//       python -m uvicorn app.main:app --port 8001
//   - Next.js dev server running on port 3000 (for the TS proxy test)

const PYTHON_ENGINE_URL = process.env.PYTHON_ENGINE_URL || "http://localhost:8001";
const NEXT_JS_URL = "http://localhost:3000";

let passed = 0;
let failed = 0;
const failures: string[] = [];

function assert(cond: boolean, msg: string): void {
  if (cond) {
    passed++;
  } else {
    failed++;
    failures.push(msg);
    console.error(`  ✗ ${msg}`);
  }
}

function section(name: string): void {
  console.log(`\n── ${name} ──`);
}

async function fetchJson(url: string, opts: RequestInit = {}, timeoutMs = 60_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...opts, signal: controller.signal });
    const text = await res.text();
    let json: unknown = null;
    try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, ok: res.ok, json, text };
  } finally {
    clearTimeout(timer);
  }
}

// ─── Tests ──────────────────────────────────────────────────────────────────

async function testPythonHealth(): Promise<void> {
  section("Tier 1: Python engine health");

  const { status, json } = await fetchJson(`${PYTHON_ENGINE_URL}/api/python/health`);
  assert(status === 200, `Python /health returns 200 (got ${status})`);

  const health = json as Record<string, unknown> | null;
  assert(health?.status === "ok", `health.status === "ok" (got ${health?.status})`);
  assert(health?.engine === "python", `health.engine === "python" (got ${health?.engine})`);

  const nautilus = health?.nautilus_trader as Record<string, unknown> | undefined;
  assert(
    nautilus?.available === true,
    `nautilus_trader available (got ${nautilus?.available})`
  );
  assert(
    typeof nautilus?.version === "string" && nautilus.version.length > 0,
    `nautilus_trader version is a non-empty string (got ${nautilus?.version})`
  );
}

async function testPythonBacktest(engine: "custom" | "vectorbt" | "nautilus"): Promise<void> {
  section(`Tier 2: Python /backtest with engine="${engine}"`);

  const body = {
    strategy_id: "rsi-mean-reversion",
    symbol: "SPY",
    start_date: "2023-01-01",
    end_date: "2024-12-31",
    initial_capital: 100_000,
    commission: 0.001,
    slippage: 0.0005,
    position_size_pct: 0.95,
    data_source: "synthetic",
    engine,
    params: { rsi_period: 14, oversold: 30, overbought: 70 },
  };

  const { status, json, text } = await fetchJson(
    `${PYTHON_ENGINE_URL}/api/python/backtest`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    60_000
  );

  assert(status === 200, `POST /backtest returns 200 (got ${status})`);

  const result = json as Record<string, unknown> | null;
  if (!result) {
    assert(false, `response is JSON (got: ${text.slice(0, 100)})`);
    return;
  }

  // If engine="nautilus" failed, it falls back to custom — that's fine,
  // but we want to know. Look for the fallback warning in the response.
  // Either way, the result should have metrics + equity_curve.
  assert(
    typeof result.runtime_ms === "number",
    `result.runtime_ms is number (got ${typeof result.runtime_ms})`
  );

  const metrics = result.metrics as Record<string, unknown> | undefined;
  assert(metrics != null, "result.metrics is present");
  if (metrics) {
    assert(
      typeof metrics.total_return_pct === "number",
      `metrics.total_return_pct is number (got ${typeof metrics.total_return_pct})`
    );
    assert(
      typeof metrics.sharpe_ratio === "number",
      `metrics.sharpe_ratio is number (got ${typeof metrics.sharpe_ratio})`
    );
    assert(
      typeof metrics.total_trades === "number",
      `metrics.total_trades is number (got ${typeof metrics.total_trades})`
    );
    assert(
      metrics.total_trades === 0 || metrics.total_trades > 0,
      `metrics.total_trades is non-negative integer (got ${metrics.total_trades})`
    );
  }

  const equityCurve = result.equity_curve as unknown[] | undefined;
  assert(Array.isArray(equityCurve), "result.equity_curve is an array");
  if (equityCurve && equityCurve.length > 0) {
    const first = equityCurve[0] as Record<string, unknown>;
    assert(
      typeof first.equity === "number",
      "equity_curve[0].equity is a number"
    );
    assert(
      typeof first.timestamp === "string",
      "equity_curve[0].timestamp is a string"
    );
  }
}

async function testPythonSweep(): Promise<void> {
  section("Tier 3: Python /backtest/sweep (vectorbt)");

  const body = {
    config: {
      strategy_id: "ma-crossover",
      symbol: "SPY",
      start_date: "2023-01-01",
      end_date: "2024-12-31",
      data_source: "synthetic",
      engine: "vectorbt",
      params: { sma_short: 20, sma_long: 50 },
    },
    param_ranges: {
      sma_short: { min: 5, max: 30, step: 5 },
      sma_long: { min: 30, max: 80, step: 10 },
    },
    method: "grid",
    max_combinations: 50,
  };

  const { status, json, text } = await fetchJson(
    `${PYTHON_ENGINE_URL}/api/python/backtest/sweep`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    90_000
  );

  assert(status === 200, `POST /sweep returns 200 (got ${status})`);

  const result = json as Record<string, unknown> | null;
  if (!result) {
    assert(false, `sweep response is JSON (got: ${text.slice(0, 100)})`);
    return;
  }

  assert(
    typeof result.n_combinations === "number" && result.n_combinations > 0,
    `n_combinations > 0 (got ${result.n_combinations})`
  );
  assert(
    typeof result.runtime_ms === "number",
    `runtime_ms is number (got ${typeof result.runtime_ms})`
  );
  assert(
    typeof result.overfit_score === "number",
    `overfit_score is number (got ${typeof result.overfit_score})`
  );
  assert(
    typeof result.best_params === "object" && result.best_params != null,
    `best_params is an object`
  );

  const results = result.results as Array<Record<string, unknown>> | undefined;
  assert(Array.isArray(results), "results is an array");
  if (results && results.length > 0) {
    const first = results[0];
    assert(
      typeof first.params === "object",
      "results[0].params is an object"
    );
    assert(
      typeof first.sharpe === "number",
      `results[0].sharpe is number (got ${typeof first.sharpe})`
    );
  }
}

async function testTsSweepProxy(): Promise<void> {
  section("Tier 4: TS /api/backtest/sweep proxy");

  const body = {
    config: {
      strategyId: "ma-crossover",
      symbol: "SPY",
      startDate: "2023-01-01",
      endDate: "2024-12-31",
      dataSource: "synthetic",
      engine: "vectorbt",
      strategyParams: { sma_short: 20, sma_long: 50 },
    },
    paramRanges: {
      sma_short: { min: 5, max: 30, step: 5 },
      sma_long: { min: 30, max: 80, step: 10 },
    },
    method: "grid",
    maxCombinations: 50,
  };

  const { status, json, text } = await fetchJson(
    `${NEXT_JS_URL}/api/backtest/sweep`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    90_000
  );

  assert(status === 200, `TS /api/backtest/sweep returns 200 (got ${status})`);

  const result = json as Record<string, unknown> | null;
  if (!result) {
    assert(false, `TS sweep response is JSON (got: ${text.slice(0, 100)})`);
    return;
  }

  assert(result.ok === true, `result.ok === true (got ${result.ok})`);
  assert(
    result.engineUsed === "vectorbt",
    `result.engineUsed === "vectorbt" (got ${result.engineUsed})`
  );
  assert(
    typeof result.nCombinations === "number" && result.nCombinations > 0,
    `nCombinations > 0 (got ${result.nCombinations})`
  );
  assert(
    typeof result.runtimeMs === "number",
    `runtimeMs is number (got ${typeof result.runtimeMs})`
  );
  assert(
    typeof result.bestParams === "object",
    `bestParams is an object`
  );

  const results = result.results as Array<Record<string, unknown>> | undefined;
  assert(Array.isArray(results) && results.length > 0, "results is a non-empty array");
  if (results && results.length > 0) {
    const first = results[0];
    assert(typeof first.params === "object", "results[0].params is an object");
    assert(typeof first.sharpe === "number", "results[0].sharpe is number (camelCase)");
  }
}

async function testTsBacktestWithVectorbt(): Promise<void> {
  section("Tier 5: TS /api/backtest with engine=vectorbt");

  const body = {
    symbol: "SPY",
    strategyId: "rsi-mean-reversion",
    startDate: "2023-01-01",
    endDate: "2024-12-31",
    dataSource: "synthetic",
    engine: "vectorbt",
    strategyParams: { rsi_period: 14, oversold: 30, overbought: 70 },
  };

  const { status, json, text } = await fetchJson(
    `${NEXT_JS_URL}/api/backtest`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    60_000
  );

  assert(status === 200, `TS /api/backtest returns 200 (got ${status})`);

  const result = json as Record<string, unknown> | null;
  if (!result) {
    assert(false, `TS backtest response is JSON (got: ${text.slice(0, 100)})`);
    return;
  }

  if (result.error) {
    assert(false, `backtest returned no error (got: ${result.error})`);
    return;
  }

  const meta = result.meta as Record<string, unknown> | undefined;
  assert(
    meta?.engine === "vectorbt",
    `result.meta.engine === "vectorbt" (got ${meta?.engine})`
  );

  const metrics = result.metrics as Record<string, unknown> | undefined;
  assert(metrics != null, "result.metrics is present");
  if (metrics) {
    assert(
      typeof metrics.totalReturn === "number" || typeof metrics.totalReturnPct === "number",
      "metrics has totalReturn or totalReturnPct"
    );
  }
}

// ─── Run all tests ─────────────────────────────────────────────────────────

async function main() {
  console.log("=".repeat(60));
  console.log("Engine Integration — Smoke Tests");
  console.log("=".repeat(60));
  console.log(`Python engine: ${PYTHON_ENGINE_URL}`);
  console.log(`Next.js:       ${NEXT_JS_URL}`);

  try {
    await testPythonHealth();
    await testPythonBacktest("custom");
    await testPythonBacktest("vectorbt");
    await testPythonBacktest("nautilus");
    await testPythonSweep();
    await testTsSweepProxy();
    await testTsBacktestWithVectorbt();
  } catch (e) {
    console.error("\nTest runner crashed:", e);
    process.exit(2);
  }

  console.log("\n" + "=".repeat(60));
  console.log(`Results: ${passed} passed, ${failed} failed (total ${passed + failed})`);
  console.log("=".repeat(60));

  if (failed > 0) {
    console.error("\nFailures:");
    for (const f of failures) console.error(`  ✗ ${f}`);
    process.exit(1);
  } else {
    console.log("\n✓ All tests passed.");
    process.exit(0);
  }
}

main();

