// lib/twilio.js
// Thin wrapper around the Twilio WhatsApp client.

const twilio = require('twilio');
const axios = require('axios');

const {
  TWILIO_ACCOUNT_SID,
  TWILIO_AUTH_TOKEN,
  TWILIO_WHATSAPP_FROM,
} = process.env;

const client = (TWILIO_ACCOUNT_SID && TWILIO_AUTH_TOKEN)
  ? twilio(TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN)
  : null;

function ensureClient() {
  if (!client) {
    throw new Error('Twilio not configured. Set TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN.');
  }
  return client;
}

// Send a plain WhatsApp text message.
async function sendWhatsApp(to, body) {
  ensureClient();
  return client.messages.create({
    from: TWILIO_WHATSAPP_FROM,
    to,
    body,
  });
}

// Send a WhatsApp message with a media URL (image, audio, etc.).
async function sendWhatsAppWithMedia(to, body, mediaUrl) {
  ensureClient();
  return client.messages.create({
    from: TWILIO_WHATSAPP_FROM,
    to,
    body,
    mediaUrl: Array.isArray(mediaUrl) ? mediaUrl : [mediaUrl],
  });
}

// Download a Twilio media resource (requires basic auth with our credentials).
// Returns { buffer, contentType }.
async function downloadTwilioMedia(mediaUrl) {
  const res = await axios.get(mediaUrl, {
    responseType: 'arraybuffer',
    auth: {
      username: TWILIO_ACCOUNT_SID,
      password: TWILIO_AUTH_TOKEN,
    },
    // Twilio responds with a 307 redirect to a signed S3 URL; axios follows by default.
    maxRedirects: 5,
    timeout: 30000,
  });
  return {
    buffer: Buffer.from(res.data),
    contentType: res.headers['content-type'] || 'application/octet-stream',
  };
}

module.exports = {
  sendWhatsApp,
  sendWhatsAppWithMedia,
  downloadTwilioMedia,
};
