// ─── Macro data provenance labels ────────────────────────────────────────────
//
// The macro-data API reports where a payload came from in `_source`:
//   "live"     — produced by the pipeline (POST /run-macro or the cron)
//   "snapshot" — the bundled last-live snapshot (src/data/macro_last_live.json),
//                real pipeline output from an earlier run, served on a fresh DB
//   "sample"   — generated sample payload (seeded demo data)
//
// Pages used to collapse everything non-live into "sample", which mislabelled
// real snapshots as simulated data. Normalise in one place.

export type MacroDataSource = "live" | "snapshot" | "sample";

export function normalizeMacroDataSource(raw: unknown): MacroDataSource {
  if (raw === "live") return "live";
  if (raw === "snapshot") return "snapshot";
  return "sample";
}

export function macroDataSourceLabel(source: MacroDataSource): string {
  if (source === "live") return "Live data";
  if (source === "snapshot") return "Snapshot data";
  return "Sample data";
}
