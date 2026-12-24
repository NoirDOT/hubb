import { NextResponse } from "next/server";
import { statementTone } from "@/lib/quant-macro/direction-state";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const prev = String(body?.prev ?? "").trim();
    const next = String(body?.next ?? "").trim();
    if (!prev || !next) {
      return NextResponse.json({ error: "Both prev and next are required" }, { status: 400 });
    }
    const result = statementTone(prev, next);
    return NextResponse.json({ ...result, _source: "live" });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to compare statements" },
      { status: 500 }
    );
  }
}
