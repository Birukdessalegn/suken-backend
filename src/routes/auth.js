const express = require('express');
const rateLimit = require('express-rate-limit');
const { v4: uuidv4 } = require('uuid');
const { query } = require('../db');
const { requireAuth, signAccessToken } = require('../middleware/auth');
const { sendEmailOtp, sendSmsOtp, verifyOtp } = require('../services/otpService');

const router = express.Router();

const otpLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 10,
  message: { error: 'Too many OTP requests. Please wait a few minutes and try again.' },
});

router.post('/email-otp/send', otpLimiter, async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!email || !email.includes('@')) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    await sendEmailOtp(email);
    return res.json({ ok: true, message: 'Verification code sent to your email.' });
  } catch (err) {
    return next(err);
  }
});

router.post('/email-otp/verify', async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const code = String(req.body.code || '').trim();
    if (!email || !code) {
      return res.status(400).json({ error: 'Email and verification code are required.' });
    }

    const check = await verifyOtp('email', email, code);
    if (!check.valid) {
      return res.status(400).json({ error: check.error });
    }

    let rows = await query('SELECT * FROM users WHERE email = ?', [email]);
    let user;
    if (rows.length === 0) {
      const uid = uuidv4();
      await query(
        "INSERT INTO users (uid, full_name, email) VALUES (?, '', ?)",
        [uid, email]
      );
      rows = await query('SELECT * FROM users WHERE uid = ?', [uid]);
    }
    user = rows[0];

    const token = signAccessToken(user);
    return res.json({ token, user });
  } catch (err) {
    return next(err);
  }
});

router.post('/sms-otp/send', otpLimiter, async (req, res, next) => {
  try {
    const phoneNumber = String(req.body.phoneNumber || '').trim();
    if (!phoneNumber.startsWith('+251')) {
      return res.status(400).json({ error: 'Please enter a valid +251 phone number.' });
    }
    await sendSmsOtp(phoneNumber);
    return res.json({ ok: true, message: 'Verification code sent via SMS.' });
  } catch (err) {
    return next(err);
  }
});

router.post('/sms-otp/verify', async (req, res, next) => {
  try {
    const phoneNumber = String(req.body.phoneNumber || '').trim();
    const code = String(req.body.code || '').trim();
    if (!phoneNumber || !code) {
      return res.status(400).json({ error: 'Phone number and verification code are required.' });
    }

    const check = await verifyOtp('sms', phoneNumber, code);
    if (!check.valid) {
      return res.status(400).json({ error: check.error });
    }

    let rows = await query('SELECT * FROM users WHERE phone_number = ?', [phoneNumber]);
    if (rows.length === 0) {
      const uid = uuidv4();
      await query(
        "INSERT INTO users (uid, full_name, phone_number) VALUES (?, '', ?)",
        [uid, phoneNumber]
      );
      rows = await query('SELECT * FROM users WHERE uid = ?', [uid]);
    }
    const user = rows[0];

    const token = signAccessToken(user);
    return res.json({ token, user });
  } catch (err) {
    return next(err);
  }
});

router.get('/me', requireAuth, async (req, res, next) => {
  try {
    const rows = await query('SELECT * FROM users WHERE uid = ?', [req.user.uid]);
    if (rows.length === 0) {
      return res.status(404).json({ error: 'User profile not found.' });
    }
    return res.json(rows[0]);
  } catch (err) {
    return next(err);
  }
});

router.put('/me', requireAuth, async (req, res, next) => {
  try {
    const { fullName, phoneNumber, email, activeShopId, preferredLocale } = req.body;
    await query(
      `UPDATE users SET
        full_name = COALESCE(?, full_name),
        phone_number = COALESCE(?, phone_number),
        email = COALESCE(?, email),
        active_shop_id = COALESCE(?, active_shop_id),
        preferred_locale = COALESCE(?, preferred_locale)
       WHERE uid = ?`,
      [
        fullName ?? null,
        phoneNumber ?? null,
        email ?? null,
        activeShopId ?? null,
        preferredLocale ?? null,
        req.user.uid,
      ]
    );
    const rows = await query('SELECT * FROM users WHERE uid = ?', [req.user.uid]);
    return res.json(rows[0]);
  } catch (err) {
    return next(err);
  }
});

router.post('/link-email/verify', requireAuth, async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const code = String(req.body.code || '').trim();
    const check = await verifyOtp('email', email, code);
    if (!check.valid) return res.status(400).json({ error: check.error });

    const existing = await query(
      'SELECT uid FROM users WHERE email = ? AND uid <> ?',
      [email, req.user.uid]
    );
    if (existing.length > 0) {
      return res.status(409).json({ error: 'This email is already linked to another account.' });
    }

    await query('UPDATE users SET email = ? WHERE uid = ?', [email, req.user.uid]);
    const rows = await query('SELECT * FROM users WHERE uid = ?', [req.user.uid]);
    return res.json(rows[0]);
  } catch (err) {
    return next(err);
  }
});

router.post('/link-phone/verify', requireAuth, async (req, res, next) => {
  try {
    const phoneNumber = String(req.body.phoneNumber || '').trim();
    const code = String(req.body.code || '').trim();
    const check = await verifyOtp('sms', phoneNumber, code);
    if (!check.valid) return res.status(400).json({ error: check.error });

    const existing = await query(
      'SELECT uid FROM users WHERE phone_number = ? AND uid <> ?',
      [phoneNumber, req.user.uid]
    );
    if (existing.length > 0) {
      return res.status(409).json({ error: 'This phone number is already linked to another account.' });
    }

    await query('UPDATE users SET phone_number = ? WHERE uid = ?', [
      phoneNumber,
      req.user.uid,
    ]);
    const rows = await query('SELECT * FROM users WHERE uid = ?', [req.user.uid]);
    return res.json(rows[0]);
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
