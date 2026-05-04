// lib/receipts.js
// High-level workflow: manager submits photo -> log to Airtable -> ask owner ->
// owner replies Yes/No -> mark Approved/Rejected and send CashApp reminder.

const at = require('./airtable');
const tw = require('./twilio');
const claude = require('./claude');

const { OWNER_WHATSAPP, OWNER_NAME = 'Boss' } = process.env;

function ownerNumber() {
  if (!OWNER_WHATSAPP) throw new Error('OWNER_WHATSAPP env var missing');
  return OWNER_WHATSAPP;
}

function fmtMoney(n) {
  if (n == null || isNaN(n)) return 'unknown amount';
  return `$${Number(n).toFixed(2)}`;
}

function shortIdFor(record) {
  // Prefer an Airtable formula/autonumber field {Receipt ID} like "R-017".
  // Fall back to the last 4 chars of the Airtable record id.
  const rid = record.get ? record.get('Receipt ID') : record.fields?.['Receipt ID'];
  if (rid) return String(rid);
  const id = record.id || '';
  return `R-${id.slice(-4).toUpperCase()}`;
}

// ---- Manager submits a receipt --------------------------------------------

// `incoming` is the parsed Twilio webhook payload (see index.js).
// Returns the message body to reply to the manager.
async function handleManagerReceipt(incoming) {
  const fromPhone = incoming.From; // e.g. "whatsapp:+15125551234"
  const manager = await at.findManagerByPhone(fromPhone);

  if (!manager) {
    return `Hi! This number isn't registered as a Black Diamond manager. Please ask ${OWNER_NAME} to add you to the Managers list in Airtable.`;
  }

  if (!incoming.NumMedia || Number(incoming.NumMedia) < 1) {
    return `Hi ${manager.name}! To submit a reimbursement, please send a clear photo of the receipt in this chat.`;
  }

  const mediaUrl = incoming.MediaUrl0;
  const mediaType = incoming.MediaContentType0 || 'image/jpeg';

  // Reject non-images (Twilio also forwards audio/video on WhatsApp).
  if (!mediaType.startsWith('image/')) {
    return `Got a ${mediaType} but I need a photo of the receipt. Please resend as an image.`;
  }

  // 1. Download the image from Twilio.
  let buffer, contentType;
  try {
    ({ buffer, contentType } = await tw.downloadTwilioMedia(mediaUrl));
  } catch (err) {
    console.error('[receipts] download failed', err.message);
    return `Couldn't download that image. Please resend.`;
  }

  // 2. OCR with Claude.
  let parsed = { amount: null, vendor: '', date: '', confidence: 'low', notes: '' };
  try {
    parsed = await claude.readReceipt(buffer, contentType);
  } catch (err) {
    console.error('[receipts] OCR failed', err.message);
  }

  // 3. Create Airtable receipt row.
  const captionText = (incoming.Body || '').trim();
  const record = await at.createReceipt({
    managerName: manager.name,
    managerRecordId: manager.id,
    amount: parsed.amount,
    vendor: parsed.vendor,
    location: manager.location,
    notes: [parsed.notes, captionText && `Manager note: ${captionText}`].filter(Boolean).join(' | '),
    fromPhone,
  });

  // 4. Attach the photo.
  try {
    await at.attachReceiptPhoto(record.id, buffer, contentType, `receipt-${record.id}.jpg`);
  } catch (err) {
    console.error('[receipts] attach failed', err.message, err.response?.data);
  }

  // 5. Forward to the owner for approval.
  const sid = shortIdFor(record);
  const ownerMsg =
    `New receipt ${sid} from ${manager.name}\n` +
    `Amount: ${fmtMoney(parsed.amount)}` +
    (parsed.vendor ? ` at ${parsed.vendor}` : '') +
    (parsed.confidence !== 'high' ? ` (OCR: ${parsed.confidence})` : '') +
    `\n\nReply YES ${sid} to approve or NO ${sid} to reject.\n` +
    `(Or just reply YES / NO for the most recent one.)`;

  try {
    await tw.sendWhatsAppWithMedia(ownerNumber(), ownerMsg, mediaUrl);
  } catch (err) {
    // Owner-side media may fail if the URL isn't reachable to WhatsApp; fall back to text.
    console.error('[receipts] owner media send failed, falling back to text', err.message);
    await tw.sendWhatsApp(ownerNumber(), ownerMsg);
  }

  // 6. Confirm to the manager.
  return (
    `Got it, ${manager.name}. Receipt ${sid} for ${fmtMoney(parsed.amount)} ` +
    `was sent to ${OWNER_NAME} for approval. We'll let you know.`
  );
}

// ---- Owner replies Yes / No -----------------------------------------------

// Detect commands like:
//   "yes"            -> approve latest pending
//   "no"             -> reject latest pending
//   "yes R-017"      -> approve specific
//   "approve R-XF3A" -> approve specific
//   "👍" / "👎"      -> approve / reject latest
function parseOwnerCommand(text) {
  if (!text) return null;
  const trimmed = text.trim();

  // 1. Detect the action verb at the very start (or a thumb emoji anywhere).
  let action = null;
  let rest = '';
  const actionMatch = trimmed.match(/^(y|yes|yep|yeah|approve|approved|ok|okay|n|no|nope|reject|rejected|deny|denied)\b\s*(.*)$/i);
  if (actionMatch) {
    const verb = actionMatch[1].toLowerCase();
    action = /^(n|no|nope|reject|rejected|deny|denied)$/.test(verb) ? 'reject' : 'approve';
    rest = actionMatch[2] || '';
  } else if (/👍/.test(trimmed)) {
    action = 'approve';
    rest = trimmed.replace(/👍/g, ' ');
  } else if (/👎/.test(trimmed)) {
    action = 'reject';
    rest = trimmed.replace(/👎/g, ' ');
  }
  if (!action) return null;

  // 2. Look for a receipt id ONLY in the text after the action verb,
  //    so "approve" isn't mis-parsed as containing "R-OVE".
  const idMatch = rest.match(/(?:^|\s)r[-\s]*0*([a-z0-9]+)/i);
  const shortId = idMatch ? `R-${idMatch[1].toUpperCase()}` : null;

  return { action, shortId };
}

async function handleOwnerReply(incoming) {
  const cmd = parseOwnerCommand(incoming.Body || '');
  if (!cmd) return null; // not an approval command; let conversational handler run later

  let record;
  if (cmd.shortId) {
    record = await at.findReceiptByShortId(cmd.shortId);
    if (!record) return `Couldn't find receipt ${cmd.shortId}. Try just "yes" or "no" for the latest.`;
  } else {
    record = await at.findLatestPendingReceipt();
    if (!record) return `No pending receipts to act on.`;
  }

  const sid = shortIdFor(record);
  const managerName = record.get('Manager Name') || 'Manager';
  const amount = record.get('Amount');
  const fromPhone = record.get('From Phone');

  if (cmd.action === 'approve') {
    await at.updateReceiptStatus(record.id, 'Approved', { 'Approved By': OWNER_NAME });

    // Notify manager + send a CashApp reminder to the owner with the manager's $cashtag.
    const manager = fromPhone ? await at.findManagerByPhone(fromPhone) : null;
    const cashtag = manager?.cashtag || '';

    if (fromPhone) {
      try {
        await tw.sendWhatsApp(
          fromPhone,
          `Receipt ${sid} for ${fmtMoney(amount)} is APPROVED. ${OWNER_NAME} will CashApp you shortly.`
        );
      } catch (err) {
        console.error('[receipts] manager notify failed', err.message);
      }
    }

    const cashLine = cashtag
      ? `Pay ${managerName} ${fmtMoney(amount)} via CashApp: ${cashtag}`
      : `Pay ${managerName} ${fmtMoney(amount)} via CashApp (no $cashtag on file).`;
    return `Approved ${sid}. ${cashLine}`;
  }

  if (cmd.action === 'reject') {
    await at.updateReceiptStatus(record.id, 'Rejected', { 'Approved By': OWNER_NAME });
    if (fromPhone) {
      try {
        await tw.sendWhatsApp(
          fromPhone,
          `Receipt ${sid} for ${fmtMoney(amount)} was NOT approved. Please follow up with ${OWNER_NAME} if needed.`
        );
      } catch (err) {
        console.error('[receipts] manager notify failed', err.message);
      }
    }
    return `Rejected ${sid}.`;
  }

  return null;
}

module.exports = {
  handleManagerReceipt,
  handleOwnerReply,
  parseOwnerCommand,
};
