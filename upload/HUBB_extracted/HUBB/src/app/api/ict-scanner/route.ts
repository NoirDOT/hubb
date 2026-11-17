import { NextResponse } from "next/server";
import type {
  IctScanConfig,
  IctScanResult,
  IctScannerResponse,
} from "@/types/ict-scanner";
import { ICT_STRATEGIES } from "@/lib/ict-scanner/strategies";
import { buildSampleScanResult, runIctScan } from "@/lib/ict-scanner/scanner";
import { getLatestScan, saveScanResult } from "@/lib/ict-scanner/persist";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { triggerIfStale } from "@/lib/auto-run";

export const dynamic = "force-dynamic";
export const maxDuration = 120; // 2 min — Yahoo fetch loop on 14 instruments

// ── GET /api/ict-scanner ───────────────────────────────────────────────
// Returns the latest scan result (from DB) + the 18 strategy definitions.
// If `?refresh=true` is passed, runs a fresh scan first (and persists).
// If no scan has ever been run, returns the sample fallback so the UI
// renders something useful on first load.

export async function GET(req: Request) {
  const url = new URL(req.url);
  const refresh = url.searchParams.get("refresh") === "true";

  let scan: IctScanResult | null = null;
  let source: "live" | "sample" = "live";

  try {
    if (refresh) {
      // Run a fresh scan, persist it, and return it
      const fresh = await runIctScan({});
      const id = await saveScanResult(fresh);
      if (id) {
        // Reload with the persisted id
        scan = await getScanByIdSafe(id);
        if (scan) scan.id = id;
      } else {
        scan = fresh;
      }
      source = scan?.source ?? "live";
    } else {
      // Try the latest persisted scan first
      scan = await getLatestScan();
      if (scan) {
        source = scan.source;
        // Auto-run if the scan is stale (>2h old) or sample
        const scanAge = scan.timestamp ? Date.now() - new Date(scan.timestamp).getTime() : Infinity;
        if (source === "sample" || scanAge > 2 * 60 * 60 * 1000) {
          triggerIfStale("ict-scanner" as any, async () => {
            const fresh = await runIctScan({});
            await saveScanResult(fresh);
          });
        }
      } else {
        // First-time users: return a sample scan so the UI isn't empty
        scan = buildSampleScanResult({});
        source = "sample";
        // Auto-run a live scan in the background
        triggerIfStale("ict-scanner" as any, async () => {
          const fresh = await runIctScan({});
          await saveScanResult(fresh);
        });
      }
    }

    const response: IctScannerResponse = {
      scan,
      strategies: ICT_STRATEGIES,
      source,
    };
    return NextResponse.json(response);
  } catch (e: unknown) {
    console.error("[ICT-SCANNER API] GET failed:", e);
    // Degrade to sample data on error so the UI still renders
    const sample = buildSampleScanResult({});
    const response: IctScannerResponse = {
      scan: sample,
      strategies: ICT_STRATEGIES,
      source: "sample",
    };
    return NextResponse.json({
      ...response,
      error: (e instanceof Error ? e.message : "scan failed"),
    });
  }
}

// ── POST /api/ict-scanner ──────────────────────────────────────────────
// Triggers a new scan with optional config overrides.
// Body shape: { strategies?: string[], instruments?: string[],
//               timeframe?: string, minConfidence?: number }
// Returns the fresh scan result.

export async function POST(req: Request) {
  // ── Auth gate (no-op when auth disabled) ────────────────────────────────
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }

  // ── Rate limit: 5/min per IP (Yahoo fetch loop on 14 instruments) ───────
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anonymous";
  const rl = rateLimit(`post:ict-scanner:${ip}`, 5);
  if (!rl.ok) {
    return NextResponse.json(
      { error: "Rate limit exceeded. Retry shortly." },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) },
      }
    );
  }

  let body: IctScanConfig = {};
  try {
    body = (await req.json()) as IctScanConfig;
  } catch {
    // empty / invalid body — run with defaults
    body = {};
  }

  const config: IctScanConfig = {
    strategies: Array.isArray(body.strategies) ? body.strategies : undefined,
    instruments: Array.isArray(body.instruments) ? body.instruments : undefined,
    timeframe: typeof body.timeframe === "string" ? body.timeframe : "15m",
    minConfidence:
      typeof body.minConfidence === "number" ? body.minConfidence : 0,
  };

  try {
    const fresh = await runIctScan(config);
    const id = await saveScanResult(fresh);
    if (id) {
      // Reload with persisted id so the response carries the row id
      const reloaded = await getScanByIdSafe(id);
      if (reloaded) reloaded.id = id;
      const response: IctScannerResponse = {
        scan: reloaded ?? fresh,
        strategies: ICT_STRATEGIES,
        source: fresh.source,
      };
      return NextResponse.json(response);
    }
    const response: IctScannerResponse = {
      scan: fresh,
      strategies: ICT_STRATEGIES,
      source: fresh.source,
    };
    return NextResponse.json(response);
  } catch (e: unknown) {
    console.error("[ICT-SCANNER API] POST failed:", e);
    // Degrade to sample data on error
    const sample = buildSampleScanResult(config);
    return NextResponse.json(
      {
        scan: sample,
        strategies: ICT_STRATEGIES,
        source: "sample",
        error: (e instanceof Error ? e.message : "scan failed"),
      },
      { status: 500 }
    );
  }
}

// Helper — wrapper that swallows exceptions from getScanById (which is
// already try/catch'd internally but we double-guard against any
// unexpected Prisma error).
async function getScanByIdSafe(id: string): Promise<IctScanResult | null> {
  try {
    const { getScanById } = await import("@/lib/ict-scanner/persist");
    return await getScanById(id);
  } catch {
    return null;
  }
}
