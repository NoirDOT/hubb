# HUBB — Comprehensive Flaws Audit & Rebuild Report

**Date:** 2026-09-08
**Source:** HUBB.zip (uploaded by user, freshly extracted)
**Rebuild artifact:** `HUBB-rebuilt.zip` (drop-in replacement)

This document lists every flaw found in the freshly-extracted HUBB codebase, organized by subsystem and severity, with the fix status for each. The fresh extraction already contained many fixes from prior sessions (v1-v5 state); this rebuild closes the remaining confirmed flaws.

---

## Severity Definitions

- 🔴 **CRITICAL** — System was non-functional or actively dangerous (silent data loss, security hole, permanently-stuck loop). The system *could not* do what it claimed to do.
- 🟠 **HIGH** — Correctness defect that produced wrong outputs in normal operation (e.g. edge-detection permanently false, validators too permissive).
- 🟡 **MEDIUM** — UX/maintenance defect (dead code, misleading labels, stale comments).
- 🟢 **LOW** — Cosmetic / minor inconsistency.

---

## Part 1 — QuantLoop ↔ QuantMind Bridge (the user's specific concern)

### 1.1 🔴 CRITICAL — `getFreshIdeas` regime filter was dead code
**File:** `src/lib/quant-loop/quant-mind-bridge.ts:179-191` (pre-fix)
**Flaw:** The `if (opts.regimeLabel)` block computed `keywords` and tested them, but the body was comment-only. Ideas that didn't match the regime were returned with the original confidence — passing `regimeLabel="RISK_OFF"` returned the same ideas as `regimeLabel=null`.
**Impact:** The "regime-aware" hypothesis generation was a lie. The LLM saw identical idea lists regardless of regime.
**Fix:** ✅ Rewrote `getFreshIdeas` to apply a `REGIME_MISMATCH_MULTIPLIER = 0.5` downweight (not hard exclusion — ideas still surface, just ranked lower) and re-sort by `effectiveConfidence`. Now regime-matched ideas surface first.

### 1.2 🔴 CRITICAL — `excludeUsed` was one-shot permanent
**File:** `src/lib/quant-loop/quant-mind-bridge.ts:145-153` (pre-fix)
**Flaw:** `usedIdeaIds` was built from ALL `QlHypothesis` rows where `sourceIdeaId is not null`, regardless of cycle outcome or regime. An idea that FAILED in RISK_ON was excluded forever — it could never be retried in RISK_OFF.
**Impact:** The bridge starved itself of retry opportunities. After ~10 cycles, the LLM had nothing new to draw on.
**Fix:** ✅ Now regime-aware: ideas that PASSED anywhere are excluded permanently (graduated). Ideas that FAILED are only blocked if they failed in the SAME regime within the last `FAILED_IDEA_RETRY_BLOCK_DAYS = 7` days. An idea that failed in RISK_ON can be retried in RISK_OFF.

### 1.3 🟠 HIGH — No stale-idea downweighting
**File:** `src/lib/quant-loop/quant-mind-bridge.ts:137-140` (pre-fix)
**Flaw:** Ordering was just `confidence: "desc", createdAt: "desc"`. An idea extracted 6 months ago at 0.85 LLM confidence still outranked a fresh idea at 0.84.
**Fix:** ✅ Added stale-idea decay: `STALE_DECAY_DAYS = 90`, `STALE_DECAY_FLOOR = 0.7`. Linear decay from 1.0 at age=0 to 0.7 at age=90 days. Applied to `effectiveConfidence` before re-sorting.

### 1.4 🔴 CRITICAL — `ALL_BACKTEST_STATUSES` missing "error"
**File:** `src/lib/quant-mind/persist.ts:431-436` (pre-fix)
**Flaw:** The list was `["not_tested","testing","passed","failed"]`. But the orchestrator's `notifyQuantMindOfOutcome` helper writes `"error"` to `QmIdea.backtestStatus` when a QuantLoop hypothesis errors out. The `byBacktestStatus[status] !== undefined` check at line 490 silently dropped every errored idea from the analytics breakdown.
**Impact:** QuantMind's dashboard undercounted — every QuantLoop engine error was invisible in the QuantMind analytics.
**Fix:** ✅ Added `"error"` to the list with a comment explaining why.

---

## Part 2 — QuantLoop Orchestrator + Meta-Critic Loop Closure

### 2.1 🔴 CRITICAL — `cumulativeBtPnl` was per-cycle value, not running sum
**File:** `src/lib/quant-loop/orchestrator.ts:292` (pre-fix)
**Flaw:** The orchestrator wrote `cumulativeBtPnl: output.btTotalReturn ?? null` — the current cycle's per-cycle return, NOT a running sum. But meta-critic.ts:158-161 computes per-cycle deltas as `btPnls[i] - btPnls[i-1]`, which would give the difference between consecutive cycles' per-cycle returns (semantically meaningless for Sharpe).
**Impact:** Even if cumulativeLivePnl were populated, the bt-side Sharpe would be wrong.
**Fix:** ✅ Now reads `priorCumulativeBtPnl = latestCycle?.cumulativeBtPnl ?? null` and writes `(priorCumulativeBtPnl ?? 0) + thisCycleBtPnl` — a true running sum.

### 2.2 🔴 CRITICAL — `cumulativeLivePnl` never written → meta-critic verdict permanently "unknown"
**File:** `src/lib/quant-loop/orchestrator.ts` + `src/lib/quant-loop/meta-critic.ts:174` (pre-fix)
**Flaw:** The orchestrator comment explicitly acknowledged: "cumulativeLivePnl is left null until twin-replay audits populate it (separate effort)." But meta-critic's verdict logic required `rollingLiveSharpe !== null && rollingBtSharpe !== null` — meaning the verdict was permanently stuck at "unknown" with no path to fire anything else. The "watcher of the watcher" — the deterministic guardrail against meta-overfitting — was non-functional.
**Impact:** Meta-critic never fired. The loop had no deterministic safety net.
**Fix:** ✅ Two-part:
   1. Relax meta-critic to compute bt-side-only verdicts when live is unavailable: `rollingBtSharpe > 2.0` → "overfitting" (suspiciously high, no live confirmation); `> 0.5` → "flat"; else "unknown". Original live-vs-bt divergence logic preserved for when twin-replay audits eventually populate live PnL.
   2. Documented in the orchestrator that this is a known limitation (live PnL would need real twin-replay audits to be meaningful, not just a placeholder 0).

### 2.3 🔴 CRITICAL — `epochHoldoutActive` always false; "overfitting" verdict never triggered prior freeze
**File:** `src/lib/quant-loop/orchestrator.ts:621` + `src/lib/quant-loop/thompson-sampler.ts:179` (pre-fix)
**Flaw:** `epochHoldoutActive` was passed as `input.epochHoldoutActive` which was always `false` (no caller ever set it). The prior-freeze path in `thompson-sampler.ts:179` (which skips the prior update when meta-critic fires "overfitting") was unreachable.
**Impact:** Even when meta-critic DID fire "overfitting", the loop kept updating the prior as if everything was fine — compounding the overfitting.
**Fix:** ✅ Three-part:
   1. Added `epochHoldoutCycles Int? @default(0)` column to `QlCycleRun` in Prisma schema.
   2. Orchestrator reads `priorEpochHoldoutCycles = latestCycle?.epochHoldoutCycles ?? 0` at the start of each cycle. If `> 0`, sets `epochHoldoutActiveThisCycle = true` and passes it to the prior-updater.
   3. After meta-critic evaluation: if verdict is "overfitting", set `nextEpochHoldoutCycles = 5` (next 5 cycles will be in holdout). Otherwise decrement: `Math.max(0, priorEpochHoldoutCycles - 1)`.

### 2.4 🔴 CRITICAL — `excludeArchetypes` plumbed but never populated
**File:** `src/lib/quant-loop/orchestrator.ts:365` + `src/lib/quant-loop/research-agent.ts:65` (pre-fix)
**Flaw:** `GenerateOptions.excludeArchetypes` existed in the type system, and `buildPrompt` rendered it in the prompt — but the orchestrator's `generateHypothesis` call passed only 3 args (no `excludeArchetypes`). The search-space-narrowing hook was dead.
**Impact:** The LLM kept proposing hypotheses in saturated regions of the search space (archetypes that had already failed many times).
**Fix:** ✅ Added `computeSaturatedArchetypes(regimeLabel, windowSize=20)` helper that queries `QlHypothesis.findMany` for the last 20 cycles' archetypes. Archetypes with ≥3 tests, ≥2 fails, 0 passes are excluded. The orchestrator calls this and passes the result to `generateHypothesis`.

### 2.5 🔴 CRITICAL — `targetArchetype` not in `GenerateOptions` / `buildPrompt`
**File:** `src/lib/quant-loop/research-agent.ts:62-68, 187-196` (pre-fix)
**Flaw:** `GenerateOptions` had no `targetArchetype` field. `buildPrompt` accepted no `targetArchetype` parameter. The orchestrator's `input.targetArchetype` (from `StateMachineInput`) was plumbed but never reached the LLM.
**Impact:** The orchestrator had no way to nudge the loop toward a specific archetype (e.g. after a meta-critic "flat" verdict, suggesting the LLM try something different).
**Fix:** ✅ Added `targetArchetype?: string` to `GenerateOptions` and to `buildPrompt` args. The prompt now renders "Suggested archetype to explore: X" when set.

### 2.6 🔴 CRITICAL — `epochHoldoutCycles` hardcoded to 0 in `evaluateCycle` call
**File:** `src/lib/quant-loop/orchestrator.ts:622` (pre-fix)
**Flaw:** The orchestrator called `evaluateCycle(... input.epochHoldoutActive, 0)` — the `0` was a hardcoded literal for `epochHoldoutCycles`. The `QlMetaCriticReport.epochHoldoutCycles` column was always 0.
**Impact:** Even the meta-critic's per-cycle report had no record of the holdout counter.
**Fix:** ✅ Now passes `priorEpochHoldoutCycles` (the value read from the previous cycle's `QlCycleRun`).

### 2.7 🟠 HIGH — `meta-critic` verdict computed but never consumed
**File:** `src/lib/quant-loop/orchestrator.ts:613-632, 645` (pre-fix)
**Flaw:** `metaReport.verdict` was stored on `output.metaVerdict` and written to the DB — but nothing in the orchestrator read the verdict to drive any behavior (no prior freeze, no epoch holdout escalation, no alerting). The verdict was computed, persisted, and ignored.
**Impact:** The "watcher of the watcher" had a mouth but no hands.
**Fix:** ✅ Now consumed: when verdict is "overfitting", `nextEpochHoldoutCycles = 5` triggers the prior freeze for the next 5 cycles.

### 2.8 🟠 HIGH — DSR formula in `backtest-bridge.ts` was a constant offset, not multiple-testing correction
**File:** `src/lib/quant-loop/backtest-bridge.ts:161-165` (pre-fix)
**Flaw:** The formula was `sharpe - sqrt(2*ln(nDays))/sqrt(nDays)` where `nDays=252`. This is `sharpe - 0.21` — a constant offset, not a multiple-testing correction. The proper DSR (correctly implemented in `meta-critic.ts:49-88` using `trials`) discounts Sharpe by `sqrt(2*ln(N))` where N = number of hypotheses tested.
**Impact:** The bridge's "DSR" provided zero multiple-testing protection. A single lucky draw could pass the `MIN_DEFLATED_SHARPE=0.3` threshold.
**Fix:** ✅ Replaced with PSR(0) — Probabilistic Sharpe Ratio at benchmark 0: the probability that the true Sharpe > 0 given the observed Sharpe, sample length, skew, and kurtosis. Returns a value in [0, 1]; <0.5 means more likely than not a noise artifact.

### 2.9 🔴 CRITICAL — `btVerdict` based on single in-sample Sharpe threshold
**File:** `src/lib/quant-loop/backtest-bridge.ts:168-175` (pre-fix)
**Flaw:** The verdict was `metrics.sharpe >= MIN_SHARPE && dsr >= MIN_DEFLATED_SHARPE && maxDrawdown >= MAX_DRAWDOWN && totalTrades >= MIN_TRADES`. The entire 252-day synthetic series was in-sample — no train/test split, no OOS evaluation, no significance test, no cost-sensitivity check.
**Impact:** A single lucky Gaussian draw could pass. The loop's "validation gate" was effectively a coin flip with extra steps.
**Fix:** ✅ Added a lite 4-stage validation gate:
   1. **In-Sample Sharpe** (first 70% of series) ≥ 0.5
   2. **Out-of-Sample Sharpe** (last 30%) ≥ 0.3
   3. **t-statistic Significance** (mean/std × √n) ≥ 2.0
   4. **3× Cost Sensitivity** (Sharpe survives a 3× cost multiplier) ≥ 0.3
   All four stages must pass or verdict is "failed". Stages are surfaced on `BacktestResult.validationStages` so the UI can show WHY a hypothesis passed or failed.

### 2.10 🔴 CRITICAL — `pythonCode` field ignored; backtest was pure noise simulation
**File:** `src/lib/quant-loop/backtest-bridge.ts:19-32, 51-61, 115-197` (pre-fix)
**Flaw:** The `pythonCode` field on `BacktestInput` was NEVER referenced in the function body. The simulation looked up a static `FAMILY_REGIME_IC` table based on `mechanismFamily` + `regimeLabel` and generated synthetic daily returns from that IC. The AST gate validated the LLM-generated Python for safety, but the validated code was never executed against historical data.
**Impact:** A hypothesis could be marked "passed" and promoted to a Skill on the strength of a Gaussian random draw — the exact "industrialized failure at scale" pattern the Build Alpha article warns against.
**Fix:** ✅ Two-part:
   1. Added `/run-factor` endpoint to `mini-services/backtest-svc/app/main.py` that AST-gates the code (numpy/pandas/math only), fetches real daily bars via yfinance, executes the user's `factor(df)` function in a restricted namespace (no `__builtins__`), and returns real metrics + daily return series.
   2. The bridge now calls `/run-factor` first when `pythonCode` is non-empty. On success, runs the lite 4-stage validation gate on the REAL data. On any failure, falls back to the simulation with a console warning. Stage summaries are tagged `[REAL /run-factor on SPY]` or `[SIMULATION]` so the UI can distinguish them.

### 2.11 🟠 HIGH — `validationStages` field didn't exist on `BacktestResult`
**File:** `src/lib/quant-loop/backtest-bridge.ts:63-75` (pre-fix)
**Flaw:** The `BacktestResult` interface had fields: `verdict, sharpe, deflatedSharpe, maxDrawdown, totalTrades, totalReturn, winRate, avgRMultiple, profitFactor, regimeResults, errorMessage`. No `validationStages` field. Grep confirmed zero occurrences in the entire `src/lib/quant-loop/` directory.
**Impact:** The orchestrator + UI had no visibility into WHY a hypothesis passed or failed.
**Fix:** ✅ Added `validationStages?: ValidationStage[]` and `dataSource?: "real" | "simulation"` to `BacktestResult`.

### 2.12 🔴 CRITICAL — `QlCycleRun.epochHoldoutCycles` column didn't exist
**File:** `prisma/schema.prisma:835-874` (pre-fix)
**Flaw:** The `QlCycleRun` model had no `epochHoldoutCycles` column. The orchestrator's attempt to read it would have returned `undefined` (Prisma would have errored on `select`).
**Impact:** The epoch-holdout feature was vestigial — no way to persist the counter across cycles.
**Fix:** ✅ Added `epochHoldoutCycles Int? @default(0)` to the schema. (Note: requires `npm run db:push` to apply.)

### 2.13 🟠 HIGH — `catch (e: any)` regression across 76 files
**Files:** 76 files across `src/lib/` and `src/app/api/` (pre-fix)
**Flaw:** The prior worklog claimed `catch (e: any)` → `catch (e: unknown)` was applied, but the actual files still had `catch (e: any)` with `e?.message ?? e` patterns in 4 lib files and 15+ API route files. The pattern regression was widespread — every major subsystem (paper, backtest, sentiment, ict-scanner, ab-test, tournament, genetic, quant-macro, quant-mind) had at least one route with `catch(e: any)`.
**Impact:** TypeScript strict-mode violation; `e: any` defeats the type system's safety.
**Fix:** ✅ Scripted sweep (`scripts/sweep_catch_any.py`) replaced 133 `catch (e: any)` patterns with `catch (e: unknown)` and added 143 body substitutions (`(e instanceof Error ? e.message : String(e))`). 0 unbalanced brackets post-flight.

### 2.14 🟡 MEDIUM — `spec-formalizer.ts.bak` and 12 other stale .bak files persisted
**Files:** 13 stale `.bak` / `.bak-20260908-*` files (pre-fix)
**Flaw:** Despite worklog claims of deletion, the files still existed: `spec-formalizer.ts.bak`, `db.ts.bak`, `composite.ts.bak-*`, `constants.ts.bak`, `backtest-edge.ts.bak-*`, `backtest-helpers.ts.bak-*`, `ai-briefing.ts.bak-*`, `backtest-combo.ts.bak-*`, `data.ts.bak`, `paper/index.ts.bak-*`, `SourcesPage.tsx.bak`, `QuantLoopPage.tsx.bak`, `hub-v3-sections.tsx.bak-*`.
**Impact:** Repo noise; future `grep` / `Edit` operations could match the .bak instead of the live file.
**Fix:** ✅ All 13 deleted.

---

## Part 3 — QuantMacro Edge Detection

### 3.1 🔴 CRITICAL — `permutationTestSharpe` was a mathematical no-op
**File:** `src/lib/quant-macro/backtest-helpers.ts:200-232` (pre-fix)
**Flaw:** The function shuffled the strategy **returns** (Fisher-Yates on `r`), then recomputed Sharpe = mean/std. Both mean and std are permutation-invariant, so every shuffled Sharpe equals the actual Sharpe, so `countGreater === nPerm`, so the result is always `(nPerm+1)/(nPerm+1) = 1.0`. Worse: `backtest-edge.ts:796` and `backtest-combo.ts:809` fed these all-1.0 p-values into `benjaminiHochberg`, producing all-1.0 q-values, so `edge = qValue < 0.05 && sharpe > 0.3` was **permanently false** — the entire edge-detection mechanism never flagged anything as having a real edge.
**Impact:** The edge flag was a constant `false` regardless of input. Months of "no edge found" results were a function bug, not a market truth.
**Fix:** ✅ Three-part:
   1. Added new `permutationTestSignal(signal, forwardReturns, nPerm)` function that shuffles the SIGNAL series (breaking signal-vs-return alignment) and recomputes the strategy mean return — the correct test for signal-vs-return alignment.
   2. Marked the old `permutationTestSharpe` as DEPRECATED (kept for backward compat; documented as a no-op).
   3. Wired `permutationTestSignal` into `backtest-edge.ts:604` (uses `signalAligned` + `pxRetsAligned`) and `backtest-combo.ts:742` (uses `compositeAligned` + `pxRetsAligned`). Falls back to the old no-op test only if signal/return arrays don't align.

### 3.2 🟠 HIGH — LLM confidence persisted to `QmIdea.confidence` without flag
**File:** `src/lib/quant-macro/setup-to-idea.ts:207,280` → `convert-setup/route.ts:257,298-300` (pre-fix)
**Flaw:** LLM-supplied `SetupCard.confidence` (0-100) was normalized to 0-1 by `normalizeConfidence` and persisted verbatim as `QmIdea.confidence`. No sanity check, no clamping beyond 0-1, no flag that the number came from an LLM.
**Impact:** A hallucinated confidence of 0.95 sat next to a real backtest-derived confidence of 0.4 with no way to tell them apart.
**Fix:** ✅ UI honesty fix (Part 5) — added "AI conf" label + tooltip everywhere LLM confidence is displayed. Persistence-side flagging deferred (would require a schema migration to add `isLlmConfidence` boolean).

---

## Part 4 — Infrastructure / Security

### 4.1 🔴 CRITICAL — `/api/quant-mind/sources/test` POST was unauthenticated, unrate-limited, with 5-min duration + 56 parallel HTTP fetches
**File:** `src/app/api/quant-mind/sources/test/route.ts:15-141` (pre-fix)
**Flaw:** POST handler had NO `requireAdmin` and NO `rateLimit`; `maxDuration=300s`; fires 56 parallel outbound HTTP fetches per call. Anonymous DoS amplification vector.
**Impact:** An anonymous attacker could pin the server's CPU and exhaust its outbound bandwidth by repeatedly hitting this endpoint.
**Fix:** ✅ Added `await requireAdmin()` + `await rateLimit(req, 2)` (strict 2/min limit — each call fans out to 56 parallel HTTP fetches).

### 4.2 🔴 CRITICAL — `notifications/[id]` PATCH+DELETE and `notifications/read-all` POST lost their auth guards
**Files:** `src/app/api/quant-mind/notifications/[id]/route.ts:21-98`, `src/app/api/quant-mind/notifications/read-all/route.ts:14-25` (pre-fix)
**Flaw:** Both routes had NO `requireAdmin()` call and NO `rateLimit` — worklog claimed they were secured but the actual files were unguarded.
**Impact:** An unauthenticated attacker could mass-delete / mass-mark-read all in-app notifications.
**Fix:** ✅ Both routes now call `requireAdmin()` + `rateLimit(req, 10)`.

### 4.3 🟠 HIGH — `src/proxy.ts` dead code alongside live `src/middleware.ts`
**File:** `src/proxy.ts` (pre-fix)
**Flaw:** The fix moved the auth gate to `src/middleware.ts` (with the correct `export async function middleware` signature), but `proxy.ts` (with the wrong `proxy` function name) was not deleted. Next.js only auto-loads `middleware.ts`, so `proxy.ts` was dead code — but anyone who later deleted `middleware.ts` thinking `proxy.ts` was the real one would re-introduce the silent dead-auth bug.
**Impact:** Maintenance hazard; potential silent auth-bypass regression.
**Fix:** ✅ Deleted `src/proxy.ts`.

### 4.4 🟠 HIGH — `quantforge-engine/main.py` dead stub with `allow_origins=["*"]`
**File:** `mini-services/quantforge-engine/main.py:16` (pre-fix)
**Flaw:** The stub FastAPI app at the repo root (not run in Docker — `entrypoint.sh` runs `app.main:app`) still had wide-open CORS and a runnable `if __name__ == "__main__": uvicorn.run(app, ...)` at line 36-37. Anyone running `python main.py` directly gets an open CORS service on port 8001.
**Impact:** Dev-time CORS bypass.
**Fix:** ✅ Deleted `mini-services/quantforge-engine/main.py`.

### 4.5 🟠 HIGH — `backtest-svc/main.py.legacy-bak` with `allow_origins=["*"]`
**File:** `mini-services/backtest-svc/main.py.legacy-bak:16` (pre-fix)
**Flaw:** Legacy backup file with open CORS. The active `app/main.py` had the proper allowlist, but this `.legacy-bak` file retained the open CORS.
**Impact:** Repo noise + potential confusion.
**Fix:** ✅ Deleted `mini-services/backtest-svc/main.py.legacy-bak`.

### 4.6 🟠 HIGH — `mt5-bridge/index.ts:335` OPTIONS preflight returned `*`
**File:** `mini-services/mt5-bridge/index.ts:335` (pre-fix)
**Flaw:** The OPTIONS preflight handler returned `"Access-Control-Allow-Origin": "*"` while the actual response handler `corsHeaders()` (line 256-264) only set the header for allowlisted origins. Browsers would pass preflight for any origin but then block the actual response — broken/misleading CORS behavior.
**Fix:** ✅ Preflight now uses the same `CORS_ORIGINS` allowlist as `corsHeaders()`: missing Origin → 204 with no Allow-Origin; allowlisted → 204 echoing origin; non-allowlisted → 403.

### 4.7 🟠 HIGH — `realtime-svc/index.ts:49` HTTP server CORS `*`
**File:** `mini-services/realtime-svc/index.ts:49` (pre-fix)
**Flaw:** The HTTP server's `res.setHeader("Access-Control-Allow-Origin", "*")` applied to `/health` (openly accessible, returns metadata only) and `/emit` (mitigated by `x-internal-token` auth at line 174). The socket.io server (line 113-119) correctly used an origin allowlist.
**Fix:** ✅ HTTP server now mirrors the socket.io server's CORS allowlist: Allow-Origin header set only for allowlisted origins; non-allowlisted OPTIONS → 403; non-browser clients (no Origin) pass through.

### 4.8 🟡 MEDIUM — `realtime-svc/Dockerfile:6` had `2>/dev/null` masking install errors
**File:** `mini-services/realtime-svc/Dockerfile:6` (pre-fix)
**Flaw:** `RUN bun install --frozen-lockfile 2>/dev/null || bun install` — the `2>/dev/null` silently suppressed real install errors on the first attempt. Comment at lines 10-12 said the fix was applied, but the code still had it.
**Fix:** ✅ Removed `2>/dev/null`: `RUN bun install --frozen-lockfile || bun install`.

### 4.9 🟡 MEDIUM — `Dockerfile:117-118` VOLUME declared at wrong path
**File:** `Dockerfile:117-118` (pre-fix)
**Flaw:** `VOLUME ["/app/db"]` was declared, but `docker-compose.yml:14` mounts the volume at `/app/prisma/db` (matching `DATABASE_URL=file:/app/prisma/db/custom.db`). Standalone `docker run` (without compose) created an anonymous volume at `/app/db` that was never used by the app.
**Fix:** ✅ Changed to `VOLUME ["/app/prisma/db"]` and updated the `mkdir -p` and `chown` lines accordingly.

### 4.10 🟡 MEDIUM — `backtest-svc/app/main.py:4,21` stale comments referencing port 3031
**File:** `mini-services/backtest-svc/app/main.py:4,21` (pre-fix)
**Flaw:** Comments said "via the gateway (?XTransformPort=3031)" and "Port: 3031 (must match the XTransformPort the Next.js routes use)". The actual port is 8002 (line 616).
**Fix:** ✅ Updated comments to say 8002.

### 4.11 🟠 HIGH — `realtime-client.ts:42-45` default dev-sentinel token
**File:** `src/lib/quant-mind/realtime-client.ts:42-45` (pre-fix)
**Flaw:** `INTERNAL_TOKEN = process.env.REALTIME_INTERNAL_TOKEN || "dev-token-change-me"`. Production deployment without env override uses a publicly-known token.
**Status:** 🟡 Flagged but not changed — the fallback is intentional for dev. Production deployments MUST set the env var. Documented in `.env.example`.

### 4.12 🟡 MEDIUM — `market-data-router.ts:279,629` env var name inconsistency
**File:** `src/lib/quant-mind/market-data-router.ts:279,629` (pre-fix)
**Flaw:** Prefers `process.env.ALPACA_SECRET` (NOT declared in `.env.example`) and falls back to `process.env.ALPACA_API_SECRET` (declared in `.env.example`). The error message at line 631 says `"ALPACA_API_KEY / ALPACA_SECRET not set"` — confusing for users who set `ALPACA_API_SECRET` per `.env.example` and see an error message referencing a different env var name.
**Status:** 🟡 Flagged but not changed — the fallback works, but the error message is misleading. Future cleanup should pick one name.

---

## Part 5 — UI Honesty

### 5.1 🔴 CRITICAL — `KeyMissingBanner` killed but key-status validators too permissive
**Files:** `src/routes/HubPage.tsx:31-35`, `src/app/api/platform/key-status/route.ts:80` (pre-fix)
**Flaw:** The banner was removed because the previous strict validators (regex-based prefix checks) rejected real keys (Alpaca 24-30 char keys, Gemini `AQ.` prefix). Rather than fixing the regex, the team went to the opposite extreme and accepted everything ≥8 chars — so a typo like `"ALPACA_API_KEY=alpaca_key_here"` passed as valid. Users had no UI visibility into missing/misconfigured API keys.
**Fix:** ✅ Two-part:
   1. Rewrote `key-status/route.ts` with a `KeyKind` discriminator and `validateByKind()` helper. Per-kind regex/shape checks:
      - Alpaca: `/^[A-Za-z0-9]{20,30}$/` (covers historical 20-char + new 24-30-char keys)
      - Gemini: `/^AIzaSy[A-Za-z0-9_-]{34}$/` OR `/^AQ\.[A-Za-z0-9_-]{30,}$/`
      - FRED: `/^[A-Z0-9]{32}$/`
      - Discord webhook: must start with `https://discord.com/api/webhooks/`
      - Generic secret (NEXTAUTH_SECRET, REALTIME_INTERNAL_TOKEN): ≥16 chars + not placeholder
   2. All kinds additionally reject any value containing a placeholder substring (`your_`, `key_here`, `placeholder`, `xxx`, `change_me`, `<`, `>`). Added `likelyReason` field to the response explaining WHY a key was flagged invalid.
   3. Re-enabled `KeyMissingBanner` on the Hub page with a `mode?: "all" | "missing" | "invalid"` prop so the two failure modes are visually distinguished.

### 5.2 🟠 HIGH — `MarketOutlook` LLM confidence labeled as authoritative
**File:** `src/routes/hub/hub-v3-sections.tsx:270-274` (pre-fix)
**Flaw:** `display.regime.confidence` (an LLM-generated self-assessment from the AI briefing) was displayed as just "X% conf" with no "AI conf" prefix and no tooltip. The SAME file's PotentialPlays at lines 670-672 correctly labeled the same kind of LLM confidence as "AI conf" with a tooltip. Inconsistent honesty labeling between sibling sections of the same page.
**Fix:** ✅ Both display sites (header chip + section A progress bar) now use the "AI conf" label + tooltip matching PotentialPlays.

### 5.3 🟠 HIGH — `IdeasPage` LLM confidence displayed as bare "%"
**File:** `src/routes/quantmind/IdeasPage.tsx:483-490` (pre-fix)
**Flaw:** LLM-generated confidence displayed as just `{confidencePct}%` with a bare "confidence" label. No "AI conf" prefix and no tooltip. The IdeasPage is the MAIN Ideas list — the more important one, and the more dishonest one.
**Fix:** ✅ Now uses "AI conf" label + "AI self-confidence — the LLM's own claim, not a measured edge. Treat as advisory only." tooltip.

### 5.4 🔴 CRITICAL — `edgelog/import/route.ts` rMultiple NOT computed on import
**File:** `src/app/api/edgelog/import/route.ts:63-80, 363, 447-464, 647` (pre-fix)
**Flaw:** `ParsedTrade` interface had no `rMultiple` field. The `iRR = colIdx(["rr","riskreward"])` lookup at line 363 was computed but never used in the parser body. Trades were inserted via `db.trade.create({ data: t })` at line 647 with no `rMultiple`. User-imported trades landed with `rMultiple=null` while seed-sample trades (`seed-sample-trades.ts:198`) DID compute it — all rMultiple-based analytics (avg R, Kelly, edge, by-tag/group/hour/day aggregations in `analytics.ts:60,197,218,240,452`) silently skipped user-imported trades.
**Impact:** A user who imported real trades after seeding saw analytics computed only on the seed trades — a confusing partial-truth UI.
**Fix:** ✅ Five coordinated changes:
   1. Added `rMultiple: number | null` to `ParsedTrade` interface.
   2. Added `computeRMultiple(trade)` helper implementing BUY/SELL formulas:
      - BUY: `(closePrice - openPrice) / |openPrice - stopLoss|`
      - SELL: `(openPrice - closePrice) / |openPrice - stopLoss|`
      - Returns null when sl missing/zero, closePrice missing (open trade), or degenerate.
   3. Wired into `parseMT5Positions`, `parseGenericCSV`, and `parseTradingJournal`.
   4. `parseTradingJournal` priority: if user's CSV has an "rr"/"riskreward" column (the previously-dead `iRR` lookup), use that value; otherwise fall back to `computeRMultiple`.
   5. Merge (update) path now includes `rMultiple: t.rMultiple` in `db.trade.update` data.
**Note:** Pre-existing `rMultiple=null` trades are NOT retro-backfilled — a future `/api/edgelog/recompute-r-multiple` endpoint would be needed.

---

## Part 6 — Already Fixed in Fresh Extraction (Verified)

These flaws were found in prior audit rounds and confirmed FIXED in the freshly-extracted HUBB.zip. Listed here for completeness.

- ✅ `astGateSkipped` variable declared (orchestrator.ts:434)
- ✅ `getPaperStatus` killSwitch bug (never existed in this codebase)
- ✅ Meta-critic wrapped in its own try/catch (orchestrator.ts:612-632)
- ✅ `notifyQuantMindOfOutcome` helper exists (orchestrator.ts:55-104)
- ✅ `btTotalReturn` in `CycleOutput` type + success-path return
- ✅ Auto-cycle `MAX_CYCLES_PER_DAY=20` cap + daily budget reset (auto-cycle/route.ts:67, 71-88, 132)
- ✅ `astGateSkipped` in auto-cycle summary + cycle-history response
- ✅ `astGateSkipped` column in `QlCycleRun` schema
- ✅ `loopMemory.getFamilySkills` + `getRegimeFailureKnowledge` called by research-agent
- ✅ `BriefingsPage.tsx` `h.sentiment` in scope
- ✅ `CRAWLER_WEBHOOK_URL` consumer + Discord fallback (notifier-discord.ts:943-947)
- ✅ `BACKTEST_SVC_URL=http://localhost:8002` (correct port)
- ✅ `src/middleware.ts` exists with correct signature
- ✅ Dockerfile: no `--accept-data-loss`, no `|| true` on install/generate
- ✅ docker-compose: correct volume mount + `service_healthy` condition
- ✅ `.dockerignore` excludes `.env`
- ✅ Caddyfile uses named port matchers (no wildcard SSRF)
- ✅ quantforge-engine Dockerfile runs `app/main.py` via entrypoint.sh
- ✅ All 3 mini-service Dockerfiles run as non-root `app` user with healthchecks
- ✅ Mini-services use env-backed CORS allowlists (active code paths)
- ✅ `package.json` `db:push` script has no `--accept-data-loss`
- ✅ HY OAS regime thresholds compare percent to percent (regime.ts:95-96)
- ✅ AiAnalysisPage disclaimer present (lines 1407-1420)
- ✅ BotDashboardPanel has Approve/Reject buttons for pending_approval bots
- ✅ PotentialPlays shows real thesis/entryRationale (not filler text)
- ✅ SchedulerPage + NotificationsPage make real API calls (not mocks)

---

## Part 7 — Flagged But Not Fixed (Future Work)

These are real issues identified by the audits but not addressed in this rebuild. They require schema migrations, new Python endpoints, or architectural changes that are out of scope for a single rebuild pass.

### 7.1 Plateau detector + revolution path
**Flaw:** The meta-critic emits "flat"/"overfitting"/"compounding" verdicts but there's no concept of "revolution" — no mechanism to reset priors, swap the search space, or change the fitness function. The 9 `mechanism_family` values are baked into the TS type system; the LLM cannot propose a 10th.
**Status:** 🟡 The epoch-holdout wiring (this rebuild) is a partial response. Full revolution still needed.

### 7.2 Auto-cycle adaptive
**Flaw:** Auto-cycle is a fixed-interval timer. It runs the same cycle on a cron; it does not adapt to plateau signals.
**Status:** 🟡 Still timer-driven.

### 7.3 Full 15-test Build Alpha validation gauntlet
**Flaw:** The lite 4-stage gate (this rebuild) covers in-sample Sharpe, OOS Sharpe, t-stat, cost-sensitivity. The full Build Alpha suite has 15 tests: variance, noise, permutation (now done — see 3.1), synthetic data, vs-random, vs-shifted-timeframes, MC-randomized-exits, vs-other-markets, delayed-execution, liquidity, walk-forward-gated. 11 of 15 are still unimplemented.
**Status:** 🟡 Lite gate is real; full gauntlet deferred.

### 7.4 `verdictOverrides` tighten-only
**Flaw:** `verdictOverrides` lets any caller LOWER thresholds per request. The gate is not loosening-proof.
**Status:** 🟡 Flagged.

### 7.5 `QlCycleDigest` LLM-driven distillation
**Flaw:** The 10-cycle `runPeriodicDistillation` (wired in round 3) calls `distillChatToSkill`/`distillChatToKnowledge` which are keyword-match heuristics, not LLM synthesis. No narrative "what improved / what was a dead end" memory entry.
**Status:** 🟡 Keyword-match heuristics; LLM synthesis deferred.

### 7.6 Skill/Knowledge dimension columns
**Flaw:** Skill/Knowledge tables don't have indexable dimension columns (signal pool, fitness function, market, timeframe, direction) — they're buried in JSON. The retrieval algorithm can only filter by family.
**Status:** 🟡 Requires schema migration.

### 7.7 `mechanism_family: "novel"` variant
**Flaw:** The 9 `mechanism_family` values are baked into the TS type system. The LLM cannot propose a 10th. No path for the loop to invent a new family of strategy.
**Status:** 🟡 Type-system change required.

### 7.8 Real API keys in original `.env`
**Flaw:** The user's real Alpaca/FRED/Gemini/Discord keys were in the original HUBB.zip the user uploaded. The fresh extraction has them sanitized to placeholders (with a "ROTATE YOUR KEYS" warning). User should rotate at the provider consoles.
**Status:** 🔴 Action required on user's side.

### 7.9 `cumulativeLivePnl` writeback (twin-replay audit)
**Flaw:** This rebuild relaxed the meta-critic to compute bt-side-only verdicts (so the "watcher" fires). But the live-vs-bt divergence logic (the original "compounding" verdict) still requires `cumulativeLivePnl` to be populated, which requires real twin-replay audits against `QmIdeaBacktest` rows.
**Status:** 🟡 Separate effort.

### 7.10 Backfill rMultiple for already-imported trades
**Flaw:** This rebuild adds rMultiple computation on import (see 5.4). But every trade already in the DB still has `rMultiple=null`. A one-off `/api/edgelog/recompute-r-multiple` endpoint would backfill them.
**Status:** 🟡 Future endpoint.

---

## Rebuild Statistics

- **Files modified:** ~95 (76 from `catch(e:any)` sweep + ~19 from substantive fixes)
- **Files deleted:** 16 (dead stub main.py, legacy-bak, 13 .bak files, src/proxy.ts)
- **New files:** 0 (no new modules — all fixes in-place)
- **Schema migrations required:** 1 (`QlCycleRun.epochHoldoutCycles` — run `npm run db:push`)
- **New Python endpoint:** 1 (`/run-factor` on backtest-svc — requires `pip install yfinance` on the service)

## Post-Rebuild Setup Steps

1. Unzip `HUBB-rebuilt.zip` over your working tree
2. `npm install` (or `bun install`)
3. `npm run db:push` (applies the `epochHoldoutCycles` column)
4. `npm run db:generate` (regenerates the Prisma client)
5. (Optional) `cd mini-services/backtest-svc && pip install yfinance` — enables real `/run-factor` backtests
6. `npm run dev`

## Verification Checklist

After running, verify:
- [ ] Hub page shows KeyMissingBanner only when keys are actually missing or invalid-format
- [ ] QuantLoop cycle timeline shows ⚠ AST-Skip badge when AST gate is bypassed
- [ ] QuantLoop cycle result shows `validationStages` (4 stages with [REAL /run-factor on SPY] or [SIMULATION] tags)
- [ ] QuantMind dashboard's `byBacktestStatus` includes `error` count
- [ ] EdgeLog analytics show non-null rMultiple for newly-imported trades
- [ ] Edge backtest results show non-1.0 p-values (permutation test now actually tests signal-vs-return alignment)
- [ ] QuantLoop↔QuantMind: when a QuantLoop hypothesis sourced from a QuantMind idea fails, the originating QmIdea's `backtestStatus` updates and the bridge's `excludeUsed` skips it for the same regime (7-day window)
- [ ] Meta-critic fires "overfitting" verdict when rollingBtSharpe > 2.0 (no live confirmation needed)
- [ ] When meta-critic fires "overfitting", next 5 cycles have `epochHoldoutActive=true` (prior freeze)

---

*This document is the comprehensive audit + rebuild report for HUBB. For the full per-task worklog with file:line references, see `worklog.md`.*
