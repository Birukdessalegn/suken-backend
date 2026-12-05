const express = require('express');
const rateLimit = require('express-rate-limit');
const { v4: uuidv4 } = require('uuid');
const { query, withTransaction } = require('../db');
const { requireAuth, requireShopRole, signAccessToken } = require('../middleware/auth');
const {
  INVITATION_CODE_TTL_HOURS,
  generateInvitationCode,
  hashInvitationCode,
  matchesInvitationCode,
  sendInvitationCode,
} = require('../services/invitationCodeService');

const router = express.Router({ mergeParams: true });
const invitationCodeLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 10,
  message: { error: 'Too many code attempts. Please wait a few minutes and try again.' },
});

router.get('/members', requireAuth, requireShopRole(), async (req, res, next) => {
  try {
    const rows = await query(
      'SELECT * FROM shop_members WHERE shop_id = ? ORDER BY joined_at ASC',
      [req.params.shopId]
    );
    return res.json(rows.map((m) => ({ ...m, is_active: Boolean(m.is_active) })));
  } catch (err) {
    return next(err);
  }
});

router.put(
  '/members/:memberUid',
  requireAuth,
  requireShopRole(['owner']),
  async (req, res, next) => {
    try {
      const { role, isActive } = req.body;
      await query(
        `UPDATE shop_members SET
          role = COALESCE(?, role),
          is_active = COALESCE(?, is_active)
         WHERE shop_id = ? AND uid = ?`,
        [
          role ?? null,
          isActive === undefined ? null : (isActive ? 1 : 0),
          req.params.shopId,
          req.params.memberUid,
        ]
      );
      await query(
        `INSERT INTO audit_logs (id, shop_id, actor_id, action, target_id, metadata)
         VALUES (?,?,?,?,?,?)`,
        [
          uuidv4(),
          req.params.shopId,
          req.user.uid,
          role ? 'member_role_updated' : 'member_status_updated',
          req.params.memberUid,
          JSON.stringify({ role, isActive }),
        ]
      );
      const rows = await query(
        'SELECT * FROM shop_members WHERE shop_id = ? AND uid = ?',
        [req.params.shopId, req.params.memberUid]
      );
      return res.json({ ...rows[0], is_active: Boolean(rows[0].is_active) });
    } catch (err) {
      return next(err);
    }
  }
);

router.get('/invitations', requireAuth, requireShopRole(['owner']), async (req, res, next) => {
  try {
    const rows = await query(
      'SELECT * FROM invitations WHERE shop_id = ? ORDER BY created_at DESC',
      [req.params.shopId]
    );
    return res.json(rows);
  } catch (err) {
    return next(err);
  }
});

router.post('/invitations', requireAuth, requireShopRole(['owner']), async (req, res, next) => {
  try {
    const { phoneNumber, email, role } = req.body;
    const normalizedEmail = email ? String(email).trim().toLowerCase() : null;
    const normalizedPhone = phoneNumber ? String(phoneNumber).trim() : null;
    const allowedRoles = ['owner', 'inventory_manager', 'sales_person'];
    if (Boolean(normalizedEmail) === Boolean(normalizedPhone)) {
      return res.status(400).json({ error: 'Provide exactly one email address or phone number.' });
    }
    if (
      normalizedEmail &&
      !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(normalizedEmail)
    ) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    if (normalizedPhone && !/^\+251[79]\d{8}$/.test(normalizedPhone)) {
      return res.status(400).json({ error: 'Please enter a valid +251 phone number.' });
    }
    if (!allowedRoles.includes(role)) {
      return res.status(400).json({ error: 'Please choose a valid shop role.' });
    }

    const shops = await query('SELECT name FROM shops WHERE id = ?', [
      req.params.shopId,
    ]);
    if (shops.length === 0) {
      return res.status(404).json({ error: 'Shop not found.' });
    }

    const id = uuidv4();
    const invitationCode = generateInvitationCode();
    const expiresAt = new Date(
      Date.now() + INVITATION_CODE_TTL_HOURS * 60 * 60 * 1000,
    );
    const shopName = shops[0].name;

    await withTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO invitations (id, shop_id, shop_name, phone_number, email, role, invited_by, status)
         VALUES (?,?,?,?,?,?,?,'pending')`,
        [
          id,
          req.params.shopId,
          shopName,
          normalizedPhone,
          normalizedEmail,
          role,
          req.user.uid,
        ]
      );
      await tx.query(
        `INSERT INTO invitation_codes (invitation_id, code_hash, expires_at)
         VALUES (?,?,?)`,
        [id, hashInvitationCode(invitationCode), expiresAt]
      );
    });

    try {
      await sendInvitationCode({
        channel: normalizedEmail ? 'email' : 'sms',
        target: normalizedEmail || normalizedPhone,
        code: invitationCode,
        shopName,
        role,
      });
    } catch (error) {
      await withTransaction(async (tx) => {
        await tx.query(
          "UPDATE invitations SET status = 'revoked' WHERE id = ? AND status = 'pending'",
          [id]
        );
        await tx.query(
          'UPDATE invitation_codes SET consumed = 1 WHERE invitation_id = ?',
          [id]
        );
      });
      throw error;
    }

    await query(
      `INSERT INTO audit_logs (id, shop_id, actor_id, action, target_id, metadata)
       VALUES (?,?,?,'invitation_sent',?,?)`,
      [
        uuidv4(),
        req.params.shopId,
        req.user.uid,
        id,
        JSON.stringify({
          role,
          phoneNumber: normalizedPhone,
          email: normalizedEmail,
        }),
      ]
    );
    const rows = await query(
      `SELECT id, shop_id, shop_name, phone_number, email, role, invited_by,
              status, created_at, updated_at
       FROM invitations WHERE id = ?`,
      [id]
    );
    return res.status(201).json(rows[0]);
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/invitations/:invitationId/revoke',
  requireAuth,
  requireShopRole(['owner']),
  async (req, res, next) => {
    try {
      await query(
        "UPDATE invitations SET status = 'revoked' WHERE id = ? AND shop_id = ?",
        [req.params.invitationId, req.params.shopId]
      );
      return res.json({ ok: true });
    } catch (err) {
      return next(err);
    }
  }
);

router.get('/audit-logs', requireAuth, requireShopRole(['owner']), async (req, res, next) => {
  try {
    const rows = await query(
      'SELECT * FROM audit_logs WHERE shop_id = ? ORDER BY created_at DESC LIMIT 100',
      [req.params.shopId]
    );
    return res.json(
      rows.map((r) => ({
        ...r,
        metadata: typeof r.metadata === 'string' ? JSON.parse(r.metadata) : (r.metadata || {}),
      }))
    );
  } catch (err) {
    return next(err);
  }
});

// User-scoped pending invitations router
const userInvitationsRouter = express.Router();

userInvitationsRouter.post(
  '/verify-code',
  invitationCodeLimiter,
  async (req, res, next) => {
    try {
      const email = req.body.email
        ? String(req.body.email).trim().toLowerCase()
        : null;
      const phoneNumber = req.body.phoneNumber
        ? String(req.body.phoneNumber).trim()
        : null;
      const code = String(req.body.code || '').trim();
      if (Boolean(email) === Boolean(phoneNumber) || !/^\d{6}$/.test(code)) {
        return res.status(400).json({
          error: 'Enter the invited email or phone number and its six-digit code.',
        });
      }

      const target = email || phoneNumber;
      const accepted = await withTransaction(async (tx) => {
        const invitations = await tx.query(
          `SELECT i.id, i.shop_id, i.role, i.invited_by,
                  c.code_hash, c.expires_at AS code_expires_at,
                  c.attempts AS code_attempts
           FROM invitations i
           JOIN invitation_codes c ON c.invitation_id = i.id
           WHERE i.status = 'pending'
             AND c.consumed = 0
             AND ${email ? 'LOWER(i.email) = ?' : 'i.phone_number = ?'}
           ORDER BY i.created_at DESC
           FOR UPDATE`,
          [target]
        );

        let matchedInvitation;
        for (const invitation of invitations) {
          if (new Date(invitation.code_expires_at).getTime() <= Date.now()) {
            await tx.query(
              'UPDATE invitation_codes SET consumed = 1 WHERE invitation_id = ?',
              [invitation.id]
            );
            continue;
          }
          if (
            invitation.code_attempts < 5 &&
            matchesInvitationCode(code, invitation.code_hash)
          ) {
            matchedInvitation = invitation;
            break;
          }
        }

        if (!matchedInvitation) {
          if (invitations.length > 0) {
            await tx.query(
              `UPDATE invitation_codes
               SET attempts = attempts + 1
               WHERE invitation_id IN (${invitations.map(() => '?').join(',')})
                 AND consumed = 0 AND attempts < 5`,
              invitations.map((invitation) => invitation.id)
            );
          }
          return null;
        }

        let users = await tx.query(
          email
            ? 'SELECT * FROM users WHERE email = ? FOR UPDATE'
            : 'SELECT * FROM users WHERE phone_number = ? FOR UPDATE',
          [target]
        );
        if (users.length === 0) {
          const uid = uuidv4();
          await tx.query(
            'INSERT INTO users (uid, full_name, email, phone_number) VALUES (?, ?, ?, ?)',
            [uid, '', email, phoneNumber]
          );
          users = await tx.query('SELECT * FROM users WHERE uid = ?', [uid]);
        }

        const user = users[0];
        await tx.query(
          `INSERT INTO shop_members (shop_id, uid, role, is_active, display_name, phone_number, email)
           VALUES (?,?,?,1,?,?,?)
           ON DUPLICATE KEY UPDATE role = VALUES(role), is_active = 1`,
          [
            matchedInvitation.shop_id,
            user.uid,
            matchedInvitation.role,
            user.full_name || null,
            user.phone_number || null,
            user.email || null,
          ]
        );
        await tx.query(
          "UPDATE invitations SET status = 'accepted' WHERE id = ?",
          [matchedInvitation.id]
        );
        await tx.query(
          'UPDATE invitation_codes SET consumed = 1 WHERE invitation_id = ?',
          [matchedInvitation.id]
        );
        await tx.query(
          'UPDATE users SET active_shop_id = ? WHERE uid = ?',
          [matchedInvitation.shop_id, user.uid]
        );
        await tx.query(
          `INSERT INTO audit_logs (id, shop_id, actor_id, action, target_id, metadata)
           VALUES (?,?,?,'team_invitation_accepted',?,?)`,
          [
            uuidv4(),
            matchedInvitation.shop_id,
            user.uid,
            matchedInvitation.id,
            JSON.stringify({ role: matchedInvitation.role }),
          ]
        );
        const updatedUsers = await tx.query('SELECT * FROM users WHERE uid = ?', [
          user.uid,
        ]);
        return {
          user: updatedUsers[0],
          shopId: matchedInvitation.shop_id,
        };
      });

      if (!accepted) {
        return res.status(400).json({
          error: 'The invitation code is invalid, expired, or already used.',
        });
      }

      return res.json({
        token: signAccessToken(accepted.user),
        user: accepted.user,
        shopId: accepted.shopId,
      });
    } catch (err) {
      return next(err);
    }
  }
);

userInvitationsRouter.get('/pending', requireAuth, async (req, res, next) => {
  try {
    const userRows = await query('SELECT phone_number, email FROM users WHERE uid = ?', [
      req.user.uid,
    ]);
    const user = userRows[0] || {};
    if (!user.phone_number && !user.email) {
      return res.json([]);
    }
    const rows = await query(
      `SELECT * FROM invitations
       WHERE status = 'pending'
         AND ((phone_number IS NOT NULL AND phone_number = ?)
           OR (email IS NOT NULL AND LOWER(email) = LOWER(?)))
       ORDER BY created_at DESC`,
      [user.phone_number || '__none__', user.email || '__none__']
    );
    return res.json(rows);
  } catch (err) {
    return next(err);
  }
});

userInvitationsRouter.post('/:invitationId/respond', requireAuth, async (req, res, next) => {
  try {
    const accept = req.body.accept === true;
    await withTransaction(async (tx) => {
      const invRows = await tx.query(
        'SELECT * FROM invitations WHERE id = ? FOR UPDATE',
        [req.params.invitationId]
      );
      if (invRows.length === 0) {
        const err = new Error('Invitation not found.');
        err.status = 404;
        throw err;
      }
      const inv = invRows[0];
      await tx.query('UPDATE invitations SET status = ? WHERE id = ?', [
        accept ? 'accepted' : 'declined',
        inv.id,
      ]);

      if (accept) {
        const userRows = await tx.query('SELECT * FROM users WHERE uid = ?', [
          req.user.uid,
        ]);
        const user = userRows[0] || {};
        await tx.query(
          `INSERT INTO shop_members (shop_id, uid, role, is_active, display_name, phone_number, email)
           VALUES (?,?,?,1,?,?,?)
           ON DUPLICATE KEY UPDATE
             role = VALUES(role), is_active = 1`,
          [
            inv.shop_id,
            req.user.uid,
            inv.role,
            user.full_name || null,
            user.phone_number || null,
            user.email || null,
          ]
        );
      }
    });
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

module.exports = { teamRouter: router, userInvitationsRouter };
