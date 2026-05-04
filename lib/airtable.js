// lib/airtable.js
// All Airtable reads/writes for the receipt workflow.
// Tables expected: Receipts, Managers (see AIRTABLE_SCHEMA.md).

const Airtable = require('airtable');
const axios = require('axios');

const {
  AIRTABLE_API_KEY,
  AIRTABLE_BASE_ID,
  AIRTABLE_TABLE_RECEIPTS = 'Receipts',
  AIRTABLE_TABLE_MANAGERS = 'Managers',
} = process.env;

if (!AIRTABLE_API_KEY || !AIRTABLE_BASE_ID) {
  console.warn('[airtable] Missing AIRTABLE_API_KEY or AIRTABLE_BASE_ID');
}

const base = new Airtable({ apiKey: AIRTABLE_API_KEY }).base(AIRTABLE_BASE_ID);

// Normalize a phone number to digits-only for comparison.
// "whatsapp:+15125551234" -> "15125551234"
function normalizePhone(p) {
  if (!p) return '';
  return String(p).replace(/\D/g, '');
}

// ----- Managers ---------------------------------------------------------------

async function findManagerByPhone(phone) {
  const target = normalizePhone(phone);
  if (!target) return null;

  const records = await base(AIRTABLE_TABLE_MANAGERS)
    .select({ maxRecords: 200 })
    .all();

  for (const r of records) {
    const candidate = normalizePhone(r.get('Phone'));
    if (candidate && candidate === target) {
      return {
        id: r.id,
        name: r.get('Name') || 'Unknown',
        phone: r.get('Phone'),
        cashtag: r.get('CashApp') || '',
        location: r.get('Location') || '',
      };
    }
  }
  return null;
}

// ----- Receipts ---------------------------------------------------------------

// Create a new pending receipt.
// fields: { managerName, managerRecordId, amount, vendor, location, notes, fromPhone }
// Returns the created Airtable record (with .id and .fields).
async function createReceipt(fields) {
  const today = new Date();
  const created = await base(AIRTABLE_TABLE_RECEIPTS).create([
    {
      fields: {
        'Manager': fields.managerRecordId ? [fields.managerRecordId] : undefined,
        'Manager Name': fields.managerName || '',
        'Amount': typeof fields.amount === 'number' ? fields.amount : null,
        'Vendor': fields.vendor || '',
        'Location': fields.location || '',
        'Notes': fields.notes || '',
        'From Phone': fields.fromPhone || '',
        'Status': 'Pending',
        'Submitted At': today.toISOString(),
      },
    },
  ]);
  return created[0];
}

// Attach a photo to a receipt by uploading to Airtable's content API.
// `imageBuffer` is a Node Buffer; `contentType` is a MIME string.
async function attachReceiptPhoto(recordId, imageBuffer, contentType, filename = 'receipt.jpg') {
  const url = `https://content.airtable.com/v0/${AIRTABLE_BASE_ID}/${recordId}/Receipt%20Photo/uploadAttachment`;
  const body = {
    contentType,
    file: imageBuffer.toString('base64'),
    filename,
  };
  const res = await axios.post(url, body, {
    headers: {
      Authorization: `Bearer ${AIRTABLE_API_KEY}`,
      'Content-Type': 'application/json',
    },
    timeout: 30000,
  });
  return res.data;
}

// Find the most recent Pending receipt (used when Owner just replies "Yes/No").
async function findLatestPendingReceipt() {
  const records = await base(AIRTABLE_TABLE_RECEIPTS)
    .select({
      maxRecords: 1,
      filterByFormula: `{Status} = 'Pending'`,
      sort: [{ field: 'Submitted At', direction: 'desc' }],
    })
    .firstPage();
  return records[0] || null;
}

// Find a receipt by its short id (e.g. "R-017"). Stored in {Receipt ID} formula or autonumber.
async function findReceiptByShortId(shortId) {
  const clean = String(shortId).trim().toUpperCase();
  const records = await base(AIRTABLE_TABLE_RECEIPTS)
    .select({
      maxRecords: 1,
      filterByFormula: `{Receipt ID} = '${clean}'`,
    })
    .firstPage();
  return records[0] || null;
}

async function updateReceiptStatus(recordId, status, extra = {}) {
  const fields = { Status: status, ...extra };
  if (status === 'Approved' || status === 'Rejected') {
    fields['Decided At'] = new Date().toISOString();
  }
  const updated = await base(AIRTABLE_TABLE_RECEIPTS).update([
    { id: recordId, fields },
  ]);
  return updated[0];
}

// ----- Read helpers used later by the daily voice digest --------------------

async function countPendingReceipts() {
  const records = await base(AIRTABLE_TABLE_RECEIPTS)
    .select({
      filterByFormula: `{Status} = 'Pending'`,
      fields: ['Status'],
    })
    .all();
  return records.length;
}

module.exports = {
  base,
  findManagerByPhone,
  createReceipt,
  attachReceiptPhoto,
  findLatestPendingReceipt,
  findReceiptByShortId,
  updateReceiptStatus,
  countPendingReceipts,
  normalizePhone,
};
