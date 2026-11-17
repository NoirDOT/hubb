import { NextResponse } from "next/server";
import { getTickerQuotes } from "@/lib/hub-data";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(getTickerQuotes());
}
