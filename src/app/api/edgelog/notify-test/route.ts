import { NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { pushToChannels, getConfiguredChannels } from "@/lib/edgelog/channels";

export const dynamic = "force-dynamic";

// POST — sends a test notification to all configured channels.
// Used by the Notification Settings panel's "Send test" button.
export async function POST() {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  const sent = await pushToChannels({
    title: "EdgeLog test notification",
    message: "If you're reading this, your journal alerts are wired up. Process over outcomes.",
    severity: "low",
    emoji: "🔔",
  });
  return NextResponse.json({
    ok: true,
    sent,
    configured: getConfiguredChannels(),
  });
}
