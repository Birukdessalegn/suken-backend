const crypto = require('crypto');
const nodemailer = require('nodemailer');
const { v4: uuidv4 } = require('uuid');
const { query } = require('../db');

const OTP_TTL_MINUTES = 5;
const MAX_ATTEMPTS = 5;

function hashOtp(code) {
  return crypto.createHash('sha256').update(String(code)).digest('hex');
}

function generateSixDigitOtp() {
  return String(crypto.randomInt(100000, 1000000));
}

function createTransporter() {
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 465),
    secure: process.env.SMTP_SECURE !== 'false',
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });
}

async function sendEmailOtp(email) {
  const normalized = email.trim().toLowerCase();
  const code = generateSixDigitOtp();
  const expiresAt = new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000);

  await query(
    `INSERT INTO otp_codes (id, channel, target, code_hash, expires_at)
     VALUES (?, 'email', ?, ?, ?)`,
    [uuidv4(), normalized, hashOtp(code), expiresAt]
  );

  if (!process.env.SMTP_HOST || !process.env.SMTP_USER) {
    throw new Error('Email SMTP is not configured on the server.');
  }

  const transporter = createTransporter();
  const info = await transporter.sendMail({
  from: process.env.SMTP_FROM || process.env.SMTP_USER,
  to: normalized,
  subject: 'Your Suken Beje Verification Code',
  text: `Your Suken Beje verification code is: ${code}\n\nThis code expires in ${OTP_TTL_MINUTES} minutes.`,
  html: `
    <div style="font-family:sans-serif;max-width:440px;margin:auto;padding:24px;border:1px solid #eceaf2;border-radius:12px;">
      <h2 style="color:#402078;">Suken Beje (ሱቄን በእጄ)</h2>
      <p>Use this verification code to sign in:</p>
      <div style="font-size:28px;font-weight:800;letter-spacing:6px;color:#402078;padding:12px 0;">${code}</div>
      <p style="color:#666;font-size:13px;">This code expires in ${OTP_TTL_MINUTES} minutes.</p>
    </div>
  `,
});

console.log('OTP email accepted by SMTP:', {
  accepted: info.accepted,
  rejected: info.rejected,
  response: info.response,
  messageId: info.messageId,
});
}

async function sendSmsOtp(phoneNumber) {
  const normalized = phoneNumber.trim();
  const smsUrl = process.env.ETHIO_TELECOM_SMS_URL;
  if (!smsUrl) {
    throw new Error('SMS OTP is not active yet. Please sign in with Email OTP.');
  }

  const code = generateSixDigitOtp();
  const expiresAt = new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000);

  await query(
    `INSERT INTO otp_codes (id, channel, target, code_hash, expires_at)
     VALUES (?, 'sms', ?, ?, ?)`,
    [uuidv4(), normalized, hashOtp(code), expiresAt]
  );

  const response = await fetch(smsUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(process.env.ETHIO_TELECOM_SMS_API_KEY
        ? { Authorization: `Bearer ${process.env.ETHIO_TELECOM_SMS_API_KEY}` }
        : {}),
    },
    body: JSON.stringify({
      to: normalized,
      sender: process.env.ETHIO_TELECOM_SMS_SENDER || 'SukenBeje',
      message: `Your Suken Beje verification code is ${code}. Valid for ${OTP_TTL_MINUTES} minutes.`,
    }),
  });

  if (!response.ok) {
    throw new Error('Failed to send SMS OTP via gateway.');
  }
}

async function verifyOtp(channel, target, code) {
  const normalized =
    channel === 'email' ? target.trim().toLowerCase() : target.trim();

  const rows = await query(
    `SELECT * FROM otp_codes
     WHERE channel = ? AND target = ? AND consumed = 0
     ORDER BY created_at DESC LIMIT 1`,
    [channel, normalized]
  );

  if (rows.length === 0) {
    return { valid: false, error: 'No active verification code found. Request a new one.' };
  }

  const record = rows[0];
  if (new Date(record.expires_at).getTime() < Date.now()) {
    return { valid: false, error: 'The verification code has expired. Please request a new one.' };
  }
  if (record.attempts >= MAX_ATTEMPTS) {
    return { valid: false, error: 'Too many incorrect attempts. Please request a new code.' };
  }

  if (record.code_hash !== hashOtp(code.trim())) {
    await query('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?', [
      record.id,
    ]);
    return { valid: false, error: 'Incorrect verification code. Please try again.' };
  }

  await query('UPDATE otp_codes SET consumed = 1 WHERE id = ?', [record.id]);
  return { valid: true };
}

module.exports = { sendEmailOtp, sendSmsOtp, verifyOtp };
