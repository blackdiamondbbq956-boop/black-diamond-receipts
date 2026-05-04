# Black Diamond Receipts — WhatsApp Approval Bot

A real-time receipt approval workflow for Black Diamond Barbecue, deployed on Replit.

**What it does today (Phase 1):**

1. A manager sends a photo of a receipt to the Twilio WhatsApp number.
2. Claude 3.5 Sonnet reads the photo and extracts the dollar amount + vendor.
3. A row is created in Airtable (`Receipts` table) with `Status = Pending` and the photo attached.
4. The owner (you) gets the receipt forwarded on WhatsApp with a one-tap reply: `YES` or `NO`.
5. You reply `YES` (or `YES R-XXXX` for a specific one) → marked `Approved` + you get a CashApp reminder with the manager's `$cashtag`.
6. You reply `NO` → marked `Rejected`, manager is notified.

> Phase 2 (daily 8 AM voice digest) and Phase 3 (conversational queries like "show me P&L") are scaffolded for later — see "Next phases" at the bottom.

---

## What you need before starting

You said you already have these — make sure each is true:

- [ ] **Twilio account** with WhatsApp enabled. Either the Sandbox (instant, free, requires testers to send `join <code>` once) or a registered WhatsApp Business sender.
- [ ] **Airtable base** with the two tables described in [`AIRTABLE_SCHEMA.md`](./AIRTABLE_SCHEMA.md). At least one row in `Managers` with **your own** WhatsApp phone for testing.
- [ ] **Anthropic API key** (`sk-ant-...`) at <https://console.anthropic.com/>.
- [ ] **Replit account** (free tier is fine to start).

---

## Step 1 — Create the Replit project

1. Go to <https://replit.com/~> and click **Create Repl** → **Import from GitHub** (or Node.js if uploading manually).
2. Drag every file from this folder into your Repl, preserving the `lib/` subfolder.
3. Replit will detect Node and run `npm install` automatically the first time you Run.

## Step 2 — Set Secrets

In the Repl, click the lock icon ("Secrets") in the left sidebar and add each variable from `.env.example`:

| Key                        | Where to get it                                                   |
|----------------------------|-------------------------------------------------------------------|
| `TWILIO_ACCOUNT_SID`       | Twilio Console homepage                                           |
| `TWILIO_AUTH_TOKEN`        | Twilio Console homepage (click "show")                            |
| `TWILIO_WHATSAPP_FROM`     | `whatsapp:+14155238886` (sandbox) or your approved sender         |
| `AIRTABLE_API_KEY`         | <https://airtable.com/create/tokens> (PAT with read+write scopes) |
| `AIRTABLE_BASE_ID`         | From your Airtable URL, the `app...` part                         |
| `ANTHROPIC_API_KEY`        | <https://console.anthropic.com/settings/keys>                     |
| `ANTHROPIC_MODEL`          | `claude-3-5-sonnet-latest`                                        |
| `OWNER_WHATSAPP`           | Your WhatsApp number, format `whatsapp:+15125551234`              |
| `OWNER_NAME`               | `Jerry`                                                           |
| `PUBLIC_BASE_URL`          | Your Repl's public URL (see Step 4)                               |

Leave `AIRTABLE_TABLE_RECEIPTS` and `AIRTABLE_TABLE_MANAGERS` unset unless you renamed those tables.

## Step 3 — Click Run

Replit installs dependencies, then prints:

```
Black Diamond receipts listening on :3000
Webhook URL: https://black-diamond-receipts.<your-username>.repl.co/webhook/whatsapp
```

Copy that webhook URL. Open it in a new browser tab — you should see `Black Diamond Receipts: OK`.

## Step 4 — Wire Twilio's webhook to your Repl

1. In the Twilio Console, go to **Messaging → Try it out → Send a WhatsApp message** (sandbox) or your registered sender's settings.
2. Find **WHEN A MESSAGE COMES IN** and paste:
   `https://<your-repl-url>/webhook/whatsapp`
3. Method: **HTTP POST**.
4. Save.

Now go back to Replit Secrets and **set `PUBLIC_BASE_URL`** to your full Repl URL (no trailing slash). This enables Twilio signature verification.

## Step 5 — Smoke test

From your phone (the one in `OWNER_WHATSAPP` and also added as a Manager row for testing):

1. If using Twilio sandbox, send `join <your-sandbox-code>` first.
2. Send a photo of any restaurant receipt.
3. Within ~5 seconds you should see:
   - A reply: "Got it, [Name]. Receipt R-XXXX for $X was sent to Jerry…"
   - A new row in Airtable `Receipts` with the photo attached and `Status = Pending`.
   - A second WhatsApp message to the owner (you, in this test) with the photo and a YES/NO prompt.
4. Reply `YES`. You should get back a CashApp reminder, and Airtable flips to `Approved`.

## Step 6 — Keep it always-on

Replit's free tier sleeps your Repl after inactivity. Two options:

- **Easiest free**: sign up at <https://uptimerobot.com/>, create an HTTP(S) monitor that pings `https://<your-repl>/health` every 5 minutes.
- **Paid, official**: enable Replit's **Always On** ($7/mo for the Hacker plan) — toggle in the Repl settings.

---

## Troubleshooting

**"Hi! This number isn't registered..."**
The phone you sent from doesn't match any `Phone` field in `Managers`. Add the row, or check the format (`+1...`).

**Owner never gets the approval message**
Check `OWNER_WHATSAPP` is correct format `whatsapp:+15125551234`, AND the owner has joined the Twilio sandbox (`join <code>`) if you're still using sandbox.

**OCR amount is wrong**
You can edit the Amount field in Airtable directly before approving. The OCR is a starting point, not the source of truth.

**Receipt photo isn't attaching to Airtable**
Confirm the field is named exactly `Receipt Photo` (with a space) and is type **Attachment**. Check Replit logs for `[receipts] attach failed`.

**Twilio signature failure logs**
Make sure `PUBLIC_BASE_URL` matches the URL Twilio is hitting exactly (https + no trailing slash).

---

## Next phases (already scaffolded)

- **Phase 2 — Daily 8 AM voice digest via Bland AI**: A scheduled job pulls weekly profit, low-inventory items, and pending receipt count from Airtable, then triggers Bland AI to leave a voice message on your WhatsApp. The data layer in `lib/airtable.js` already has `countPendingReceipts()`.
- **Phase 3 — Reply with questions**: When you reply to the voice message with text like "show me P&L" or "what's low", route to a Claude conversational handler that queries Airtable and replies. The webhook already detects when the owner sends a non-command message and is ready to call this handler.

When you want to add either, ask me to extend `lib/airtable.js` with `getWeeklyProfit()` and `getLowInventory()`, then add `lib/bland.js` and a `/cron/daily-digest` route.
