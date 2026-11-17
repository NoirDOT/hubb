import { NextResponse } from "next/server";
import { getNews } from "@/lib/hub-data";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({ items: getNews() });
}
