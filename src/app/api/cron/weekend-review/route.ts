import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { buildWeekReview } from "@/lib/edgelog/week-review";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// ─────────────────────────────────────────────────────────────────────────────
// /api/cron/weekend-review — Vercel Cron, fires Friday 16:00 UTC.
//
// Sends the short week-in-review template to the trader's Telegram chat, with
// this week's trade count and total R already filled in. The trader fills the
// rest on the phone and saves it with `weekend <note>`.
//
// Schedule in vercel.json: "0 16 * * 5" (Friday 16:00 UTC)
// Secured by CRON_SECRET (same as the other crons).
// ─────────────────────────────────────────────────────────────────────────────

export async function GET(req: Request) {
  return run(req);
}
export async function POST(req: Request) {
  return run(req);
}

async function run(req: Request) {
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret) {
    const auth = req.headers.get("authorization") || "";
    const token = auth.replace(/^Bearer\s+/i, "");
    if (token !== cronSecret) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  }

  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  if (!botToken) {
    return NextResponse.json({ ok: false, skipped: "no TELEGRAM_BOT_TOKEN" });
  }

  // TELEGRAM_CHAT_ID wins. If it is not set, use the chat the bot saved.
  let chatId = process.env.TELEGRAM_CHAT_ID ?? null;
  if (!chatId) {
    const link = await db.telegramLink.findFirst({ orderBy: { lockedAt: "asc" } });
    chatId = link?.chatId ?? null;
  }
  if (!chatId) {
    return NextResponse.json({ ok: false, skipped: "no chat id yet — message the bot once" });
  }

  try {
    const text = await buildWeekReview();
    const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: "Markdown",
        disable_web_page_preview: true,
      }),
    });
    const json = await res.json().catch(() => null);
    return NextResponse.json({ ok: res.ok, sent: res.ok, telegram: json });
  } catch (e: unknown) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : "weekend review failed" },
      { status: 500 }
    );
  }
}
