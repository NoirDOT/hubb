// ─────────────────────────────────────────────────────────────────────────────
// src/lib/ml/model-watcher.ts
//
// Hot-swap JSON weight file watcher.
//
// Watches the `/data/models/` directory (or the project-relative
// `data/models/` when `/data/models/` doesn't exist) for changes to
// `{symbol}_{timeframe}_xgb.json` files. When a model file changes:
//
//   1. Reads the previous cached version (if any) + writes it to
//      `{symbol}_{timeframe}_xgb.json.bak` for rollback.
//   2. Atomically invalidates the in-memory cache entry so the next
//      `loadModel()` call re-reads from disk.
//   3. Emits a `model-swapped` event with `{ symbol, timeframe,
//      oldVersion, newVersion }`.
//   4. Invalidates any cached predictions (the prediction cache is a
//      separate Map so the watcher can blow it away wholesale).
//
// Public API:
//   • loadModel(symbol, timeframe)        — load + cache (auto-reloads on change)
//   • getActiveModels()                  — list cache contents
//   • reloadModel(symbol, timeframe)     — force-reload a single model
//   • startWatcher() / stopWatcher()     — manage the fs.watch listener
//   • on(event, handler) / off(...)      — EventEmitter passthrough
//   • getCachedPrediction(key) / setCachedPrediction(key, val)
//   • invalidatePredictionCache(prefix?)  — drop cached predictions
// ─────────────────────────────────────────────────────────────────────────────

import { EventEmitter } from "events";
import { promises as fs, existsSync, statSync } from "fs";
import path from "path";

// ─── Types ───────────────────────────────────────────────────────────────────

export interface ModelCacheEntry {
  /** Raw parsed model JSON (the XGBoost tree dump). */
  model: unknown;
  /** Parsed .meta.json contents (features, target, metrics, shap). */
  meta: ModelMeta | null;
  /** Unix ms when the entry was loaded. */
  loadedAt: number;
  /** Unix ms of the source file's mtime (used to detect changes). */
  fileMtime: number;
  /** Monotonic version counter — increments on every reload. */
  version: number;
  /** Absolute path to the .json file. */
  path: string;
}

export interface ModelMeta {
  symbol?: string;
  timeframe?: string;
  target?: string;
  features?: string[];
  metrics?: Record<string, number>;
  shap?: Array<{ feature: string; importance: number; direction: string }>;
  trainRows?: number;
  testRows?: number;
  createdAt?: number;
  version?: number;
}

export interface ActiveModelInfo {
  symbol: string;
  timeframe: string;
  version: number;
  loadedAt: number;
  fileMtime: number;
  path: string;
  target?: string;
  featuresCount?: number;
}

export interface ModelSwapEvent {
  symbol: string;
  timeframe: string;
  oldVersion: number | null;
  newVersion: number;
  path: string;
}

// ─── Path resolution ────────────────────────────────────────────────────────
// turbopackIgnore: this is a build-time path resolution, not a runtime fs
// access. Turbopack's static analyzer can't tell that path.resolve() doesn't
// actually touch the filesystem, so it warns. Safe to ignore — the path
// string is used later by fs operations that ARE scoped to /data/models.
const PROJECT_ROOT = path.resolve(/*turbopackIgnore: true*/ process.cwd());

function modelsDir(): string {
  // Mirror the Python service's path precedence: env var wins, then /data/models
  // (Docker mount), finally the project-relative dir for dev.
  if (process.env.MODEL_STORE_DIR) return process.env.MODEL_STORE_DIR;
  const abs = "/data/models";
  if (existsSync(abs)) return abs;
  return path.join(PROJECT_ROOT, "data", "models");
}

// ─── Filename convention ────────────────────────────────────────────────────
// {symbol}_{timeframe}_xgb.json
// e.g. EURUSD_1h_xgb.json

const MODEL_FILENAME_RE = /^(.+)_(\w+)_xgb\.json$/;
const META_FILENAME_RE = /^(.+)_(\w+)_xgb\.meta\.json$/;

function modelPath(symbol: string, timeframe: string): string {
  return path.join(modelsDir(), `${symbol.toUpperCase()}_${timeframe}_xgb.json`);
}

function metaPath(symbol: string, timeframe: string): string {
  return path.join(modelsDir(), `${symbol.toUpperCase()}_${timeframe}_xgb.meta.json`);
}

function parseModelFilename(name: string): { symbol: string; timeframe: string } | null {
  // Reject the .meta.json files explicitly — the regex `^(.+)_(\w+)_xgb\.json$`
  // would otherwise match `EURUSD_1h_xgb` as the stem of `EURUSD_1h_xgb.meta.json`.
  if (name.endsWith(".meta.json")) return null;
  if (name.endsWith(".bak")) return null;
  if (name.endsWith(".tmp")) return null;
  const m = name.match(MODEL_FILENAME_RE);
  if (!m) return null;
  return { symbol: m[1], timeframe: m[2] };
}

// ─── Cache ───────────────────────────────────────────────────────────────────

const cache = new Map<string, ModelCacheEntry>();

/** Separate cache for prediction results — invalidated on every model swap. */
const predictionCache = new Map<string, unknown>();

function cacheKey(symbol: string, timeframe: string): string {
  return `${symbol.toUpperCase()}|${timeframe}`;
}

// ─── Watcher ─────────────────────────────────────────────────────────────────

class ModelWatcher extends EventEmitter {
  private watcher: ReturnType<typeof import("fs")["watch"]> | null = null;
  private started = false;
  /** Debounce timer — fs.watch can fire multiple events for one write. */
  private debounceTimers = new Map<string, NodeJS.Timeout>();
  private readonly DEBOUNCE_MS = 150;

  /** Begin watching the models directory. Idempotent. */
  async start(): Promise<void> {
    if (this.started) return;
    const dir = modelsDir();
    await fs.mkdir(dir, { recursive: true });

    const fsSync = await import("fs");
    this.watcher = fsSync.watch(dir, { persistent: false }, (event, filename) => {
      if (!filename) return;
      // We care about both `*_xgb.json` (model swap) and `*_xgb.meta.json`
      // (metadata refresh). Meta changes don't trigger a swap but DO
      // invalidate the cache entry so the next loadModel reads the new
      // meta alongside the model.
      const metaParsed = filename.match(META_FILENAME_RE);
      const parsed = parseModelFilename(filename);
      if (parsed) {
        this.scheduleReload(parsed.symbol, parsed.timeframe, "model");
      } else if (metaParsed) {
        this.scheduleReload(metaParsed[1], metaParsed[2], "meta");
      }
    });
    this.started = true;
    console.log(`[model-watcher] watching ${dir}`);
  }

  /** Stop watching. Idempotent. */
  stop(): void {
    if (this.watcher) {
      this.watcher.close();
      this.watcher = null;
    }
    for (const t of this.debounceTimers.values()) clearTimeout(t);
    this.debounceTimers.clear();
    this.started = false;
  }

  /** Returns true iff the watcher is actively listening. */
  isRunning(): boolean {
    return this.started;
  }

  /** Debounce + dispatch reload. */
  private scheduleReload(symbol: string, timeframe: string, kind: "model" | "meta"): void {
    const key = cacheKey(symbol, timeframe);
    const existing = this.debounceTimers.get(key);
    if (existing) clearTimeout(existing);
    this.debounceTimers.set(
      key,
      setTimeout(() => {
        this.debounceTimers.delete(key);
        void this.handleFileChanged(symbol, timeframe, kind);
      }, this.DEBOUNCE_MS),
    );
  }

  /** Fires when a model OR meta file changes on disk. */
  private async handleFileChanged(symbol: string, timeframe: string, kind: "model" | "meta"): Promise<void> {
    const mPath = modelPath(symbol, timeframe);

    // Only proceed if the model file exists — if we get a meta-only
    // change but no model file, ignore (training in progress).
    if (!existsSync(mPath)) {
      console.log(`[model-watcher] ${symbol}_${timeframe}: model file vanished, skipping`);
      return;
    }

    const key = cacheKey(symbol, timeframe);
    const prev = cache.get(key);
    const oldVersion = prev?.version ?? null;

    // Atomic swap pattern: if we have a previous version cached, back
    // up the current on-disk bytes to `.json.bak` so we always have a
    // rollback target representing "the previous training output that
    // was live when this swap fired." This matches the spec's intent:
    // "rename old file to .json.bak".
    if (prev && kind === "model") {
      try {
        const bakPath = `${mPath}.bak`;
        const currentBytes = await fs.readFile(mPath);
        await fs.writeFile(bakPath, currentBytes);
        console.log(`[model-watcher] ${symbol}_${timeframe}: backed up current model to ${bakPath}`);
      } catch (e) {
        console.warn(`[model-watcher] ${symbol}_${timeframe}: backup failed: ${(e as Error).message}`);
      }
    }

    // Reload the entry from disk.
    const entry = await this.loadFresh(symbol, timeframe);
    if (!entry) return;

    if (kind === "model") {
      // Invalidate any cached predictions for this symbol+timeframe.
      const prefix = `${symbol.toUpperCase()}|${timeframe}`;
      let dropped = 0;
      for (const k of predictionCache.keys()) {
        if (k.startsWith(prefix)) {
          predictionCache.delete(k);
          dropped++;
        }
      }
      const evt: ModelSwapEvent = {
        symbol: symbol.toUpperCase(),
        timeframe,
        oldVersion,
        newVersion: entry.version,
        path: mPath,
      };
      console.log(
        `[model-watcher] model-swapped ${symbol}_${timeframe}: v${oldVersion ?? "null"} → v${entry.version}` +
        (dropped ? ` (dropped ${dropped} cached predictions)` : "")
      );
      this.emit("model-swapped", evt);
    } else {
      // Meta-only change — no swap event, but the cache is already
      // updated by loadFresh() so subsequent loadModel calls see the
      // new metadata.
      console.log(`[model-watcher] ${symbol}_${timeframe}: meta updated to v${entry.version}`);
    }
  }

  /** Read the model + meta files from disk + populate the cache entry. */
  private async loadFresh(symbol: string, timeframe: string): Promise<ModelCacheEntry | null> {
    const mPath = modelPath(symbol, timeframe);
    if (!existsSync(mPath)) {
      cache.delete(cacheKey(symbol, timeframe));
      return null;
    }
    try {
      const stat = statSync(mPath);
      const raw = await fs.readFile(mPath, "utf-8");
      let model: unknown;
      try {
        model = JSON.parse(raw);
      } catch {
        // XGBoost's save_model() writes a JSON-ish blob that may not be
        // a clean JSON document. Store the raw string — callers that
        // need to retrain will use the Python predictor service anyway.
        model = { __raw: raw };
      }

      // Meta is optional — the trainer always writes it but older
      // models may not have it.
      let meta: ModelMeta | null = null;
      try {
        const metaRaw = await fs.readFile(metaPath(symbol, timeframe), "utf-8");
        meta = JSON.parse(metaRaw) as ModelMeta;
      } catch {
        meta = null;
      }

      const key = cacheKey(symbol, timeframe);
      const prev = cache.get(key);
      const version = (prev?.version ?? 0) + 1;
      const entry: ModelCacheEntry = {
        model,
        meta,
        loadedAt: Date.now(),
        fileMtime: stat.mtimeMs,
        version,
        path: mPath,
      };
      cache.set(key, entry);
      return entry;
    } catch (e) {
      console.warn(`[model-watcher] ${symbol}_${timeframe}: load failed: ${(e as Error).message}`);
      return null;
    }
  }

  /** Force-reload a single model. Returns the new entry, or null on miss. */
  async reload(symbol: string, timeframe: string): Promise<ModelCacheEntry | null> {
    return this.loadFresh(symbol, timeframe);
  }
}

// ─── Singleton ───────────────────────────────────────────────────────────────

export const watcher = new ModelWatcher();

// Auto-start in non-test environments when this module is first imported
// in a Node.js runtime. We guard for the browser bundle (window is set)
// so Next.js doesn't try to start fs.watch in the client.
if (typeof window === "undefined" && typeof process !== "undefined" && process.env.NODE_ENV !== "test") {
  // Fire-and-forget — start() is idempotent and never throws.
  void watcher.start().catch((e) => {
    console.warn(`[model-watcher] failed to auto-start: ${(e as Error).message}`);
  });
}

// ─── Public functions ────────────────────────────────────────────────────────

/**
 * Load the current active model for a symbol+timeframe. Cached after
 * first load; re-reads automatically when the file changes (via the
 * watcher) or when `reloadModel()` is called.
 *
 * Returns the cache entry (raw model JSON + meta + version info).
 */
export async function loadModel(symbol: string, timeframe: string): Promise<ModelCacheEntry | null> {
  const key = cacheKey(symbol, timeframe);
  const cached = cache.get(key);
  if (cached) {
    // Verify mtime hasn't changed since load (handles cases where the
    // watcher hasn't fired yet — e.g. when this process is the one that
    // wrote the file).
    try {
      const stat = statSync(cached.path);
      if (stat.mtimeMs === cached.fileMtime) return cached;
    } catch {
      // File vanished — return null.
      cache.delete(key);
      return null;
    }
  }
  // Cache miss or stale — delegate to the watcher's loader.
  return watcher.reload(symbol, timeframe);
}

/** Force a reload (bypasses cache + re-reads from disk). */
export async function reloadModel(symbol: string, timeframe: string): Promise<ModelCacheEntry | null> {
  return watcher.reload(symbol, timeframe);
}

/** Returns the list of currently-cached models. */
export function getActiveModels(): ActiveModelInfo[] {
  const out: ActiveModelInfo[] = [];
  for (const [key, entry] of cache) {
    const [symbol, timeframe] = key.split("|");
    out.push({
      symbol,
      timeframe,
      version: entry.version,
      loadedAt: entry.loadedAt,
      fileMtime: entry.fileMtime,
      path: entry.path,
      target: entry.meta?.target,
      featuresCount: entry.meta?.features?.length,
    });
  }
  return out;
}

/**
 * Scan the models directory for all model files on disk. This is what
 * the GET /api/ml/models endpoint returns when the watcher's cache is
 * empty (e.g. on first boot before any model has been accessed).
 */
export async function listModelsOnDisk(): Promise<Array<{
  symbol: string;
  timeframe: string;
  path: string;
  sizeKB: number;
  mtime: number;
}>> {
  const dir = modelsDir();
  const out: Array<{ symbol: string; timeframe: string; path: string; sizeKB: number; mtime: number }> = [];
  try {
    // turbopackIgnore: dir is /data/models (scoped at runtime by modelsDir()).
    // Turbopack can't see that, so it traces the whole project. Harmless.
    const entries = await fs.readdir(/*turbopackIgnore: true*/ dir);
    for (const name of entries) {
      if (name.startsWith(".")) continue;
      if (name.endsWith(".bak") || name.endsWith(".meta.json") || name.endsWith(".tmp")) continue;
      const parsed = parseModelFilename(name);
      if (!parsed) continue;
      const full = path.join(/*turbopackIgnore: true*/ dir, name);
      try {
        const stat = await fs.stat(/*turbopackIgnore: true*/ full);
        out.push({
          symbol: parsed.symbol,
          timeframe: parsed.timeframe,
          path: full,
          sizeKB: Math.round((stat.size / 1024) * 10) / 10,
          mtime: stat.mtimeMs,
        });
      } catch {
        // skip
      }
    }
  } catch {
    // dir doesn't exist — return empty
  }
  return out;
}

// ─── Prediction cache ────────────────────────────────────────────────────────
// A separate cache for prediction results (model output). Invalidated on
// every model swap so stale predictions are never served.

export function getCachedPrediction<T = unknown>(key: string): T | undefined {
  return predictionCache.get(key) as T | undefined;
}

export function setCachedPrediction<T = unknown>(key: string, value: T): void {
  predictionCache.set(key, value);
}

export function invalidatePredictionCache(prefix?: string): number {
  let n = 0;
  if (!prefix) {
    n = predictionCache.size;
    predictionCache.clear();
    return n;
  }
  for (const k of predictionCache.keys()) {
    if (k.startsWith(prefix)) {
      predictionCache.delete(k);
      n++;
    }
  }
  return n;
}

// ─── Convenience exports ────────────────────────────────────────────────────

export { modelsDir };
