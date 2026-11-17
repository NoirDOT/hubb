import { NextResponse } from "next/server";
import { getFractalSnapshot } from "@/lib/hub-data";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(getFractalSnapshot());
}
