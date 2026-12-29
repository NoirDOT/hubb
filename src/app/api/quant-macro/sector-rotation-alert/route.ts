import { NextRequest, NextResponse } from "next/server";
import { sendAlert } from "@/lib/quant-macro/alert-delivery";

export async function POST(req: NextRequest) {
  let body: { message?: string } = {};
  try { body = await req.json(); } catch {}
  const message = String(body.message || "").trim();
  if (!message) return NextResponse.json({ error: "message required" }, { status: 400 });
  const res = await sendAlert({ kind: "sector-rotation", title: "Sector rotation change", message });
  return NextResponse.json(res);
}
