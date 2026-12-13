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
| `pb Merged` | Names the playbook on a trade line. `playbook` and `strategy` also work. |
| `/playbooks` | Lists the playbooks with their trade counts. The default has a star. |
| `default Merged` | Makes that playbook the one used when a trade line names none. |
| `/check` | Live price for every open trade, with pips and R. |
| `/chart <id>` | Sends a saved screenshot back to the phone. |
| `/open` | Lists open trades with their tickets and close buttons. |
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

## Playbooks on a trade

A trade line can name its playbook:

```text
long EURUSD 1.1000 SL 1.0980 pb Merged
```

The name can be part of the real name (`Merged` finds `Merged Range-Break`).
A line with no name goes to the default playbook. Set the default with
`default <name>`, or with the **Make default** button on the playbook page.

A trade with no playbook, or with a name that does not match, is **not saved**.
The bot lists the playbook names and shows the line to resend. This keeps the
live stats on the playbook complete.

## The risk rule

Every trade is checked before it is saved. Set the account size on the
**Account & Risk** page in EdgeLog → CONFIG. That page wins over the
environment. The bot reads it on the next message, so a change needs no
redeploy.

The environment still works as a fallback:

| Variable | Default | Meaning |
| --- | --- | --- |
| `TRADING_ACCOUNT_EQUITY` | `10000` | Account size in USD. |
| `RISK_PER_TRADE_PCT` | `0.5` | Cap for one trade, in percent. |
| `RISK_MAX_OPEN_PCT` | `1.5` | Cap for all open risk together, in percent. |

When a trade breaks a cap, or has no stop loss, the bot does not save it. It
replies with the numbers. To save it anyway, put `force` in front of the line:

```text
force long EURUSD 1.1000 SL 1.0800
```

The bot marks that trade as forced in the reply. `GET /api/edgelog/telegram`
shows the caps in use.

## Charts as screenshots

Send a chart picture to the bot. The bot saves it to the newest open trade, or
to the newest trade, or to the newest process entry. A caption becomes a note
on that trade. The picture is kept in the database, so no extra service is
needed. The bot returns an id; `/chart <id>` sends the picture back.
The limit is 5 MB per picture.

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

## Daily routine and weekend review

Two commands write the routine pages from the bot:

| Send | It saves |
| --- | --- |
| `bias EURUSD bullish` | today's bias for that pair on the Daily Routine |
| `bias` or `/routine` | shows today's bias, session and risk |
| `weekend I forced two trades` | the weekend review note for this week |

`bias` accepts `bullish`, `bearish`, `neutral`, `up`, `down`, `long`, `short`.
Each new `bias` line adds to the same day, so you can set one pair per line.
`weekend` adds a line to the same week. It keeps the earlier notes.

## Books (accounts)

Add `book <name>` to a trade line to say which account holds the trade:

    long EURUSD 1.1000 SL 1.0980 pb Merged book Prop 2

You can also set the book in the trade drawer on the Trade Log page.
An empty book means the main account. The API filter is `?book=Prop 2`.

## Writes need a login

Every write under `/api/edgelog` needs a signed-in admin, except the
Telegram webhook, which Telegram cannot log in to. The webhook is safe
because it only answers the chat it is pinned to. To turn the login on, set
`ADMIN_PASSWORD_HASH` and `NEXTAUTH_SECRET` in the host. Until then the
journal is read-only.
