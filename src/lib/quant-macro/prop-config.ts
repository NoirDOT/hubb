// ─── Prop-firm compliance config ─────────────────────────────────────────────
//
// News-trading rules stored as config. Defaults follow the plan:
//   - blackout: 15 minutes around a release (set PROP_BLACKOUT_MINUTES)
//   - restricted instruments: comma list in PROP_RESTRICTED_INSTRUMENTS
//   - max combined USD risk across correlated pairs: PROP_MAX_USD_RISK_PCT (default 1.0)
//
// The gate JSON includes `prop_blackout_active`.

export interface PropConfig {
  blackoutMinutes: number;
  restrictedInstruments: string[];
  maxCorrelatedUsdRiskPct: number;
}

export function getPropConfig(): PropConfig {
  const rawMinutes = Number(process.env.PROP_BLACKOUT_MINUTES ?? "15");
  const blackoutMinutes =
    Number.isFinite(rawMinutes) && rawMinutes >= 0 && rawMinutes <= 240 ? rawMinutes : 15;
  const restricted = (process.env.PROP_RESTRICTED_INSTRUMENTS ?? "")
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
  const rawRisk = Number(process.env.PROP_MAX_USD_RISK_PCT ?? "1.0");
  const maxCorrelatedUsdRiskPct =
    Number.isFinite(rawRisk) && rawRisk > 0 ? rawRisk : 1.0;
  return { blackoutMinutes, restrictedInstruments: restricted, maxCorrelatedUsdRiskPct };
}

export function isRestrictedInstrument(pair: string, cfg: PropConfig = getPropConfig()): boolean {
  return cfg.restrictedInstruments.includes(pair.toUpperCase().replace("/", ""));
}
