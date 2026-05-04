// lib/claude.js
// Uses Claude 3.5 Sonnet vision to read amount + vendor + date from a receipt photo.

const Anthropic = require('@anthropic-ai/sdk');

const {
  ANTHROPIC_API_KEY,
  ANTHROPIC_MODEL = 'claude-3-5-sonnet-latest',
} = process.env;

const client = ANTHROPIC_API_KEY
  ? new Anthropic({ apiKey: ANTHROPIC_API_KEY })
  : null;

const SYSTEM_PROMPT = `You are an OCR assistant for Black Diamond Barbecue restaurant receipts.
Given a single receipt image, extract these fields and reply with ONLY a single JSON object, no prose:

{
  "amount": <number, the final total the manager paid, in USD; null if not visible>,
  "vendor": <string, the merchant/store name; "" if not visible>,
  "date": <string in YYYY-MM-DD if visible, else "">,
  "confidence": <"high" | "medium" | "low">,
  "notes": <short string with anything unusual, "" if nothing>
}

Rules:
- "amount" must be the GRAND TOTAL paid (after tax/tip), not subtotal or any single line item.
- If multiple totals appear, pick the largest one labeled total/amount/balance due.
- Numbers only for "amount" (e.g. 47.83, not "$47.83").
- If the image is not a receipt, set amount to null and notes to "not a receipt".
- Output strictly valid JSON, no markdown fences.`;

// Parse a receipt image and return { amount, vendor, date, confidence, notes }.
// imageBuffer: Node Buffer of the image bytes.
// contentType: MIME type, e.g. "image/jpeg" or "image/png".
async function readReceipt(imageBuffer, contentType) {
  if (!client) {
    return { amount: null, vendor: '', date: '', confidence: 'low', notes: 'no anthropic key' };
  }

  // Anthropic vision accepts a small set of types; coerce.
  let mediaType = contentType;
  if (!['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(mediaType)) {
    mediaType = 'image/jpeg';
  }

  const response = await client.messages.create({
    model: ANTHROPIC_MODEL,
    max_tokens: 400,
    system: SYSTEM_PROMPT,
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'image',
            source: {
              type: 'base64',
              media_type: mediaType,
              data: imageBuffer.toString('base64'),
            },
          },
          { type: 'text', text: 'Extract the receipt fields as JSON.' },
        ],
      },
    ],
  });

  const text = response.content
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('')
    .trim();

  return safeParseJson(text);
}

function safeParseJson(text) {
  // Strip code fences if Claude added them despite instructions.
  let cleaned = text.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  // Find the first {...} block.
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }
  try {
    const obj = JSON.parse(cleaned);
    return {
      amount: typeof obj.amount === 'number' ? obj.amount : null,
      vendor: typeof obj.vendor === 'string' ? obj.vendor : '',
      date: typeof obj.date === 'string' ? obj.date : '',
      confidence: ['high', 'medium', 'low'].includes(obj.confidence) ? obj.confidence : 'low',
      notes: typeof obj.notes === 'string' ? obj.notes : '',
    };
  } catch (err) {
    return { amount: null, vendor: '', date: '', confidence: 'low', notes: `parse error: ${err.message}` };
  }
}

module.exports = { readReceipt };
