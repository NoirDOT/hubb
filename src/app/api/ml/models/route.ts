// ─── /api/ml/models — active model registry ─────────────────────────────────
//
// GET  — list all active models. Returns the in-memory watcher cache
//        (when populated) plus an on-disk scan for any models that
//        haven't been loaded yet. Response shape:
//          {
//            active: [{ symbol, timeframe, version, loadedAt, ... }],
//            onDisk: [{ symbol, timeframe, path, sizeKB, mtime }],
//            watcherRunning: boolean,
//            path: "/data/models/"
//          }
//
// POST — { action: "reload", symbol?, timeframe? }
//        Manually invalidate + reload a model. When symbol+timeframe
//        are omitted, invalidates ALL cached models (the next GET
//        triggers a re-scan). Returns:
//          { ok: true, reloaded: [{ symbol, timeframe, version }],
//            invalidatedPredictions: n }

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import {
  watcher,
  getActiveModels,
  reloadModel,
  listModelsOnDisk,
  invalidatePredictionCache,
  modelsDir,
  type ActiveModelInfo,
} from "@/lib/ml/model-watcher";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

// ─── GET: list active models ──────────────────────────────────────────────────

export async function GET(req: NextRequest) {
  // Auth: the model list itself isn't sensitive (no predictions are
  // returned — just metadata), but the auth layer matches the rest of
  // the ML endpoints so we keep it gated.
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }

  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "unknown";
  const rl = rateLimit(`get:ml-models:${ip}`, 30);
  if (!rl.ok) {
    return NextResponse.json(
      { error: `Rate limit: max 30 requests/minute. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.` },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) },
      },
    );
  }

  const active: ActiveModelInfo[] = getActiveModels();
  const onDisk = await listModelsOnDisk();

  // Merge: any on-disk model that isn't in the active cache is surfaced
  // with version=null (not yet loaded).
  const activeKeys = new Set(active.map((m) => `${m.symbol}|${m.timeframe}`));
  const pending = onDisk.filter((m) => !activeKeys.has(`${m.symbol}|${m.timeframe}`));

  return NextResponse.json({
    active,
    onDisk,
    pending,
    watcherRunning: watcher.isRunning(),
    path: modelsDir(),
    count: {
      active: active.length,
      onDisk: onDisk.length,
      pending: pending.length,
    },
  });
}

// ─── POST: manual reload ──────────────────────────────────────────────────────

interface ReloadBody {
  action: "reload";
  symbol?: string;
  timeframe?: string;
}

export async function POST(req: NextRequest) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }

  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "unknown";
  const rl = rateLimit(`post:ml-models:${ip}`, 10);
  if (!rl.ok) {
    return NextResponse.json(
      { error: `Rate limit: max 10 requests/minute. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.` },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) },
      },
    );
  }

  let body: ReloadBody;
  try {
    body = (await req.json()) as ReloadBody;
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON body. Expected { action: 'reload', symbol?, timeframe? }" },
      { status: 400 },
    );
  }

  if (body.action !== "reload") {
    return NextResponse.json(
      { error: `Unknown action "${body.action}". Supported: "reload".` },
      { status: 400 },
    );
  }

  // Case 1: symbol + timeframe given — reload that single model.
  if (body.symbol && body.timeframe) {
    const entry = await reloadModel(body.symbol, body.timeframe);
    const dropped = invalidatePredictionCache(`${body.symbol.toUpperCase()}|${body.timeframe}`);
    if (!entry) {
      return NextResponse.json(
        {
          ok: false,
          error: `Model not found for ${body.symbol}_${body.timeframe}. Train one via POST /api/ml/train.`,
          reloaded: [],
          invalidatedPredictions: dropped,
        },
        { status: 404 },
      );
    }
    return NextResponse.json({
      ok: true,
      reloaded: [
        {
          symbol: body.symbol.toUpperCase(),
          timeframe: body.timeframe,
          version: entry.version,
          loadedAt: entry.loadedAt,
          path: entry.path,
        },
      ],
      invalidatedPredictions: dropped,
    });
  }

  // Case 2: no symbol/timeframe — reload ALL models on disk.
  const onDisk = await listModelsOnDisk();
  const reloaded: Array<{ symbol: string; timeframe: string; version: number }> = [];
  for (const m of onDisk) {
    const entry = await reloadModel(m.symbol, m.timeframe);
    if (entry) {
      reloaded.push({
        symbol: m.symbol,
        timeframe: m.timeframe,
        version: entry.version,
      });
    }
  }
  const dropped = invalidatePredictionCache();
  return NextResponse.json({
    ok: true,
    reloaded,
    invalidatedPredictions: dropped,
  });
}
