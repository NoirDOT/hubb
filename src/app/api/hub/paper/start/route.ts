import { NextResponse } from "next/server";
import { addPaperPosition } from "@/lib/hub-data";

export const dynamic = "force-dynamic";

interface StartBody {
  strategy_id?: string;
  symbol?: string;
  direction?: "LONG" | "SHORT";
  entry?: number;
  thesis?: string;
}

export async function POST(req: Request) {
  let body: StartBody = {};
  try {
    body = (await req.json()) as StartBody;
  } catch {
    /* allow empty body */
  }

  const symbol = (body.symbol ?? "").toUpperCase().trim();
  const direction = body.direction === "SHORT" ? "SHORT" : "LONG";
  if (!symbol) {
    return NextResponse.json(
      { error: "symbol is required" },
      { status: 400 }
    );
  }
  if (!body.entry || isNaN(body.entry) || body.entry <= 0) {
    return NextResponse.json(
      { error: "entry price must be a positive number" },
      { status: 400 }
    );
  }

  const pos = addPaperPosition({
    strategy_id: body.strategy_id ?? `manual_${symbol.toLowerCase()}_${direction.toLowerCase()}`,
    symbol,
    direction,
    entry: body.entry,
    thesis: body.thesis,
  });

  return NextResponse.json(
    {
      position_id: pos.id,
      message: `Paper ${direction.toLowerCase()} on ${symbol} opened at ${pos.entry}`,
      position: pos,
    },
    { status: 201 }
  );
}
