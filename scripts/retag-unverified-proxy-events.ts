// Quarantine non-US proxy events whose FRED release date is unverified.
//
// The EUR/GBP/JPY proxy rows written by earlier backfills use OECD-sourced
// FRED series whose ALFRED first-release date is the FRED load date — often
// weeks after the national release — so reactions measured from the stamped
// instant are wrong. This retags those rows (source only; nothing is
// deleted) to "fred-proxy-unverified", which excludes them from reaction
// measurement and direction-state backfill. Reversible: set source back to
// "fred-proxy" once the dates are verified against a release calendar.
//
// Run: bun run scripts/retag-unverified-proxy-events.ts
// Requires DATABASE_URL (or DIRECT_URL) in .env.local.
// The same action is available in the UI (Advisor page → Admin maintenance).

import { retagUnverifiedProxyEvents } from "../src/lib/quant-macro/fred-proxy-backfill";

async function main() {
  console.log("[RETAG] Finding EUR/GBP/JPY proxy rows with unverified release dates...");
  const { retagged, affectedStates } = await retagUnverifiedProxyEvents();
  console.log(`[RETAG] Retagged ${retagged} rows.`);
  if (affectedStates.length > 0) {
    console.log("[RETAG] Latest EUR/GBP/JPY direction states (NOT deleted — review manually):");
    for (const s of affectedStates) {
      console.log(`  ${s.currency} ${s.stance} ${s.changedAt.slice(0, 10)} — ${s.evidence}`);
    }
    console.log(
      "[RETAG] If a state above rests on a quarantined row, delete that QmDirectionState row " +
        "and re-run the direction-state backfill (UI: Advisor page → Admin maintenance)."
    );
  }
  process.exit(0);
}

main().catch((e) => {
  console.error("[RETAG] Fatal:", e);
  process.exit(1);
});
