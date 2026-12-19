// ─── Cross‑asset confirmation checker ───────────────────────────────────────
// Checks whether multiple asset classes agree on a macro surprise direction.
// If they disagree, the signal is "confused" → sit out.
//
// Input: a map of asset → % change on the release day.
// Output: agreement score (0‑1) and a "confused" flag.

export interface AssetReaction {
  asset: string;
  change_pct: number;  // % change on release day
  expected_sign: number; // +1 for risk-on, -1 for risk-off, 0 for neutral
}

export interface ConfirmationResult {
  agreement_score: number;  // 0‑1, fraction of assets that agree
  confused: boolean;       // true if < 60% agreement
  agreeing: string[];      // assets that agree
  disagreeing: string[];   // assets that disagree
  note: string;
}

/** Check cross‑asset agreement on a macro surprise. */
export function checkCrossAssetConfirmation(
  reactions: AssetReaction[],
  minAgreement = 0.6
): ConfirmationResult {
  const agreeing: string[] = [];
  const disagreeing: string[] = [];

  for (const r of reactions) {
    const actualSign = r.change_pct > 0 ? 1 : r.change_pct < 0 ? -1 : 0;
    if (actualSign === r.expected_sign || r.expected_sign === 0) {
      agreeing.push(r.asset);
    } else {
      disagreeing.push(r.asset);
    }
  }

  const agreementScore = reactions.length > 0 ? agreeing.length / reactions.length : 0;
  const confused = agreementScore < minAgreement;

  const note = confused
    ? `Only ${Math.round(agreementScore * 100)}% of assets agree — signal is confused. Sit out.`
    : `${Math.round(agreementScore * 100)}% of assets agree — signal is clear.`;

  return {
    agreement_score: Math.round(agreementScore * 100) / 100,
    confused,
    agreeing,
    disagreeing,
    note,
  };
}