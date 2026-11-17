import { NextResponse } from "next/server";
import type { IctScanDetailResponse } from "@/types/ict-scanner";
import { getScanById } from "@/lib/ict-scanner/persist";

export const dynamic = "force-dynamic";

// ── GET /api/ict-scanner/[id] ──────────────────────────────────────────
// Returns one scan result by id (includes its signals).

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    if (!id) {
      return NextResponse.json(
        { error: "missing id" },
        { status: 400 }
      );
    }
    const scan = await getScanById(id);
    if (!scan) {
      return NextResponse.json(
        { error: "scan not found", id },
        { status: 404 }
      );
    }
    const response: IctScanDetailResponse = { scan };
    return NextResponse.json(response);
  } catch (e: unknown) {
    console.error("[ICT-SCANNER API] GET /[id] failed:", e);
    return NextResponse.json(
      { error: (e instanceof Error ? e.message : "failed to load scan") },
      { status: 500 }
    );
  }
}
