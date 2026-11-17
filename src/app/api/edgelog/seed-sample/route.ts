/**
 * POST /api/edgelog/seed-sample
 *
 * One-click "Seed sample data" endpoint for the EdgeLog Trade Log empty state.
 * Generates ~60 trades, 4 playbooks, and 3 notes so the user can explore
 * the journaling UX without running a CLI script.
 *
 * Idempotent: if trades or playbooks already exist, returns 200 with
 * `alreadySeeded: true` and does NOT mutate the DB.
 */
import { NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { seedSampleTrades } from "@/lib/edgelog/seed-sample-trades";

export const dynamic = "force-dynamic";

export async function POST() {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  try {
    const result = await seedSampleTrades();
    return NextResponse.json(result, { status: result.alreadySeeded ? 200 : 201 });
  } catch (e: unknown) {
    console.error("[edgelog/seed-sample] POST error:", e);
    return NextResponse.json(
      {
        error: (e instanceof Error ? e.message : "Failed to seed sample data"),
        tradesCreated: 0,
        playbooksCreated: 0,
        notesCreated: 0,
        alreadySeeded: false,
        message: (e instanceof Error ? e.message : "Failed to seed sample data"),
      },
      { status: 500 }
    );
  }
}
