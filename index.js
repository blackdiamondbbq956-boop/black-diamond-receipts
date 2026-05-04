// index.js - Black Diamond Barbecue WhatsApp receipt webhook server.
// Designed to run on Replit (Node 20+).

require('dotenv').config();

const express = require('express');
const twilio = require('twilio');
const { MessagingResponse } = twilio.twiml;

const receipts = require('./lib/receipts');
const { normalizePhone } = require('./lib/airtable');

const app = express();
app.use(express.urlencoded({ extended: false }));
app.use(express.json());

const {
  PORT = 3000,
  OWNER_WHATSAPP,
  TWILIO_AUTH_TOKEN,
  PUBLIC_BASE_URL,
} = process.env;

// ---------- Optional: validate Twilio webhook signatures --------------------
// Twilio sends an X-Twilio-Signature header. We verify it so randos can't POST
// fake receipts to our /webhook/whatsapp endpoint.
function verifyTwilio(req) {
  if (!TWILIO_AUTH_TOKEN) return true;             // not configured -> skip
  if (!PUBLIC_BASE_URL) return true;               // can't validate without full URL -> skip
  const signature = req.header('X-Twilio-Signature');
  if (!signature) return false;
  const fullUrl = `${PUBLIC_BASE_URL.replace(/\/$/, '')}${req.originalUrl}`;
  return twilio.validateRequest(TWILIO_AUTH_TOKEN, signature, fullUrl, req.body);
}

// ---------- Health check (Replit pings this to keep it warm) ----------------
app.get('/', (_req, res) => {
  res.type('text/plain').send('Black Diamond Receipts: OK');
});

app.get('/health', (_req, res) => {
  res.json({ ok: true, ts: new Date().toISOString() });
});

// ---------- Main WhatsApp webhook ------------------------------------------
app.post('/webhook/whatsapp', async (req, res) => {
  // Always respond fast to Twilio (TwiML 200) so it doesn't retry.
  // We use an empty TwiML response and do all replies via the REST API
  // (lib/twilio.js) so we can also message the OWNER from the same handler.
  const twiml = new MessagingResponse();
  res.type('text/xml').send(twiml.toString());

  if (!verifyTwilio(req)) {
    console.warn('[webhook] Twilio signature failed; ignoring');
    return;
  }

  const incoming = req.body || {};
  const fromPhone = incoming.From || '';
  const ownerNorm = normalizePhone(OWNER_WHATSAPP);
  const fromNorm = normalizePhone(fromPhone);
  const isOwner = ownerNorm && fromNorm && ownerNorm === fromNorm;

  try {
    if (isOwner) {
      const reply = await receipts.handleOwnerReply(incoming);
      if (reply) {
        await safeSend(fromPhone, reply);
      } else {
        // Future: route to conversational handler ("show me P&L", "what's low").
        await safeSend(
          fromPhone,
          `Got your message but no command recognized. Reply YES or NO to approve a receipt, or YES R-017 for a specific one.`
        );
      }
    } else {
      const reply = await receipts.handleManagerReceipt(incoming);
      if (reply) await safeSend(fromPhone, reply);
    }
  } catch (err) {
    console.error('[webhook] handler error', err);
    try {
      await safeSend(fromPhone, `Sorry, something broke on our end. Try again in a minute.`);
    } catch (_) {}
  }
});

// ---------- Safe outbound send (used after we've already 200'd to Twilio) ----
const { sendWhatsApp } = require('./lib/twilio');
async function safeSend(to, body) {
  try {
    await sendWhatsApp(to, body);
  } catch (err) {
    console.error('[safeSend] failed', err.message);
  }
}

// ---------- Start ------------------------------------------------------------
app.listen(PORT, () => {
  console.log(`Black Diamond receipts listening on :${PORT}`);
  console.log(`Webhook URL: ${PUBLIC_BASE_URL || 'http://localhost:' + PORT}/webhook/whatsapp`);
});
