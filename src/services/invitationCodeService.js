const crypto = require('crypto');

const INVITATION_CODE_TTL_HOURS = 24;

function generateInvitationCode() {
  return String(crypto.randomInt(100000, 1000000));
}

function hashInvitationCode(code) {
  return crypto
    .createHmac('sha256', process.env.JWT_SECRET)
    .update(String(code))
    .digest('hex');
}

function matchesInvitationCode(code, codeHash) {
  const expected = Buffer.from(codeHash, 'hex');
  const actual = Buffer.from(hashInvitationCode(code), 'hex');
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[character]));
}

async function sendInvitationCode({ channel, target, code, shopName, role }) {
  if (channel === 'email') {
    if (!process.env.SMTP_HOST || !process.env.SMTP_USER) {
      throw new Error('Email SMTP is not configured on the server.');
    }

    const nodemailer = require('nodemailer');
    const safeShopName = escapeHtml(shopName);
    const roleLabel = {
      owner: 'Owner',
      inventory_manager: 'Inventory manager',
      sales_person: 'Sales person',
    }[role];
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 465),
      secure: process.env.SMTP_SECURE !== 'false',
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    });

    await transporter.sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER,
      to: target,
      subject: `Invitation to join ${shopName} on Suken Beje`,
      text:
        `You have been invited to join ${shopName} as ${roleLabel} on Suken Beje.\n\n` +
        `Enter ${target} and this code in the app to join: ${code}\n\n` +
        `This code expires in ${INVITATION_CODE_TTL_HOURS} hours.`,
      html: `
        <div style="font-family:sans-serif;max-width:440px;margin:auto;padding:24px;border:1px solid #eceaf2;border-radius:12px;">
          <h2 style="color:#402078;margin-top:0;">Suken Beje (ሱቄን በእጄ)</h2>
          <p>You have been invited to join <strong>${safeShopName}</strong> as <strong>${roleLabel}</strong>.</p>
          <p>Open the app, choose “Are you invited?”, and enter this code:</p>
          <div style="font-size:28px;font-weight:800;letter-spacing:6px;color:#402078;padding:12px 0;">${code}</div>
          <p style="color:#666;font-size:13px;">This code expires in ${INVITATION_CODE_TTL_HOURS} hours.</p>
        </div>
      `,
    });
    return;
  }

  if (channel !== 'sms') {
    throw new Error('Unsupported invitation delivery channel.');
  }

  const smsUrl = process.env.ETHIO_TELECOM_SMS_URL;
  if (!smsUrl) {
    throw new Error('SMS invitations are not active yet. Please invite by email.');
  }

  const response = await fetch(smsUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(process.env.ETHIO_TELECOM_SMS_API_KEY
        ? { Authorization: `Bearer ${process.env.ETHIO_TELECOM_SMS_API_KEY}` }
        : {}),
    },
    body: JSON.stringify({
      to: target,
      sender: process.env.ETHIO_TELECOM_SMS_SENDER || 'SukenBeje',
      message:
        `Join ${shopName} on Suken Beje as ${role}. ` +
        `Your invitation code is ${code}. It expires in ${INVITATION_CODE_TTL_HOURS} hours.`,
    }),
  });

  if (!response.ok) {
    throw new Error('Failed to send the shop invitation by SMS.');
  }
}

module.exports = {
  INVITATION_CODE_TTL_HOURS,
  generateInvitationCode,
  hashInvitationCode,
  matchesInvitationCode,
  sendInvitationCode,
};
