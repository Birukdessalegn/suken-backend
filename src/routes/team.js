const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { query, withTransaction } = require('../db');
const { requireAuth, requireShopRole } = require('../middleware/auth');

const router = express.Router({ mergeParams: true });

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
    const { shopName, phoneNumber, email, role } = req.body;
    const id = uuidv4();
    await query(
      `INSERT INTO invitations (id, shop_id, shop_name, phone_number, email, role, invited_by, status)
       VALUES (?,?,?,?,?,?,?,'pending')`,
      [
        id,
        req.params.shopId,
        shopName || '',
        phoneNumber || null,
        email ? String(email).trim().toLowerCase() : null,
        role || 'sales_person',
        req.user.uid,
      ]
    );
    await query(
      `INSERT INTO audit_logs (id, shop_id, actor_id, action, target_id, metadata)
       VALUES (?,?,?,'invitation_sent',?,?)`,
      [uuidv4(), req.params.shopId, req.user.uid, id, JSON.stringify({ role, phoneNumber, email })]
    );
    const rows = await query('SELECT * FROM invitations WHERE id = ?', [id]);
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
