#!/usr/bin/env node
// telegram-setup.mjs — point the Telegram bot at this app.
//
// Usage:
//   node scripts/telegram-setup.mjs https://your-app.example.com
//   node scripts/telegram-setup.mjs https://your-app.example.com --delete
//
// Reads TELEGRAM_BOT_TOKEN from .env.local or from the shell. The token never
// prints. The app must be on a public HTTPS address: Telegram cannot reach a
// laptop behind a router.
//
// After this works, send the bot: long EURUSD 1.1000 SL 1.0980 TP 1.1050

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

function loadEnvLocal() {
  if (process.env.TELEGRAM_BOT_TOKEN) return;
  for (const name of [".env.local", ".env"]) {
    try {
      const text = readFileSync(resolve(process.cwd(), name), "utf8");
      for (const line of text.split("\n")) {
        const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
        if (!m) continue;
        const key = m[1];
        if (process.env[key] !== undefined) continue;
        process.env[key] = m[2].replace(/^["']|["']$/g, "");
      }
      return;
    } catch {
      /* file not there — try the next one */
    }
  }
}

const args = process.argv.slice(2);
const base = args.find((a) => !a.startsWith("--"));
const remove = args.includes("--delete");

loadEnvLocal();

const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token) {
  console.error("No TELEGRAM_BOT_TOKEN. Save it in project secrets or .env.local.");
  process.exit(1);
}

const api = `https://api.telegram.org/bot${token}`;

async function call(method, body) {
  const res = await fetch(`${api}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

const me = await call("getMe");
if (!me.json?.ok) {
  console.error("The token does not work:", me.json?.description ?? me.status);
  process.exit(1);
}
console.log(`Bot: @${me.json.result.username} (id ${me.json.result.id})`);

if (remove) {
  const del = await call("deleteWebhook", { drop_pending_updates: false });
  console.log(del.json?.ok ? "Webhook removed." : `Failed: ${del.json?.description}`);
  process.exit(del.json?.ok ? 0 : 1);
}

if (!base || !/^https:\/\//.test(base)) {
  console.error("Give a public HTTPS address, for example:");
  console.error("  node scripts/telegram-setup.mjs https://your-app.example.com");
  process.exit(1);
}

const url = `${base.replace(/\/$/, "")}/api/edgelog/telegram`;
const set = await call("setWebhook", {
  url,
  allowed_updates: ["message"],
  drop_pending_updates: true,
});
if (!set.json?.ok) {
  console.error("setWebhook failed:", set.json?.description ?? set.status);
  process.exit(1);
}

const info = await call("getWebhookInfo");
const r = info.json?.result ?? {};
console.log(`Webhook set: ${r.url ?? url}`);
console.log(`Pending updates: ${r.pending_update_count ?? 0}`);
if (r.last_error_message) {
  console.log(`Last error: ${r.last_error_message}`);
} else {
  console.log("No errors. Send the bot a test message now.");
}
