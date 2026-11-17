import { NextResponse } from "next/server";
import { getConfiguredChannels } from "@/lib/edgelog/channels";

export const dynamic = "force-dynamic";

// GET — reports which external channels are currently configured (env-driven).
// The settings panel uses this to show green/red status per channel.
export async function GET() {
  return NextResponse.json(getConfiguredChannels());
}
