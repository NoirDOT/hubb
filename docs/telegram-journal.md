# Log trades from your phone with Telegram

This is the fastest journal path. You send one message. The bot writes the trade.
No page, no form, no typing ten fields.

## What the bot understands

| You send | What it does |
| --- | --- |
| `long EURUSD 1.1000 SL 1.0980 TP 1.1050 lots 0.5` | Saves an open trade. Replies with the ticket number and the money at risk. |
| `buy XAUUSD 2300 SL 2295` | Same. Size defaults to 1.0 lot, and the bot says so. |
| `note 123456789 price stalled at the Asia low, holding` | Adds a stamped note to an open trade. The note joins the trade journal. |
| `close 123456789 1.1050` | Closes the ticket. Fills exit, profit, pips and R. |
| `after 123456789 I cut it early, no reason` | Saves the review of a closed trade. The bot refuses if the trade is still open. |
| `pre EURUSD calm London sweep of Asia low` | Saves a process entry before the trade. The emotion word is read from the line. |
| `journal GBPUSD revenge I forced this one` | Same, for a note after the trade. |
| `/open` | Lists open trades with their tickets. |
| `/stats` | Trades today and the total R. |
| `/week` | Trades, win rate and total R for the last 7 days. |
| `/id` | Your numeric chat id. |
| `/help` | The command list. |

`during` works in place of `note`. `review` and `post` work in place of `after`.
The ticket must come first on those two lines. The text after it is saved as typed.

Each note or review is one line in the trade's journal note, with a UTC time and a
label (`during` or `after close`). So one trade keeps its whole story in order.

The number order does not matter when the keyword comes first: `sl`, `tp`, `lots`.
A slash in the pair is fine (`gbp/usd` becomes `GBPUSD`).

## Setup, once

1. Open Telegram and talk to **@BotFather**. Send `/newbot`. Pick a name and a
   username. Copy the token it gives you.
2. Save the secret in Freebuff under **Settings → Project settings → Secrets**:
   - `TELEGRAM_BOT_TOKEN` — the token from BotFather.
   - `TELEGRAM_CHAT_ID` — optional. The bot locks itself to the first chat
     that writes to it. Set this only when you want to choose the chat
     yourself. Send `/id` to the bot to read it.
3. The app must be on a public HTTPS address. Telegram cannot reach a laptop.
4. Point Telegram at the app:

   ```bash
   node scripts/telegram-setup.mjs https://your-app.example.com
   ```

   The script prints the bot name, then `Webhook set`, then any last error.
   Add `--delete` to remove the webhook.
5. Check the app side in a browser:
   `https://your-app.example.com/api/edgelog/telegram` returns `ok: true` when
   both secrets are set.
6. Send the bot `long EURUSD 1.1000 SL 1.0980`. It replies with a ticket.

## Safety

- The bot locks to the first chat that writes. Another chat gets
  `Unauthorized chat_id`. The lock is a row in the `TelegramLink` table.
- `TELEGRAM_CHAT_ID` (env) overrides the table when it is set.
- The token never prints in logs or replies.
- A message that does not parse gets a short warning, not a broken trade.

## Limits

- The bot needs the database. Without `DATABASE_URL` it cannot save.
- One message is one trade. Bulk history still comes from the Import page.
- The bot does not read broker statements. Use the MT5 import for that.
