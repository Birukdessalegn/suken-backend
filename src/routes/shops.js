const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { query, withTransaction } = require('../db');
const { requireAuth, requireShopRole } = require('../middleware/auth');

const router = express.Router();

router.get('/', requireAuth, async (req, res, next) => {
  try {
    const rows = await query(
      `SELECT DISTINCT s.*
       FROM shops s
       LEFT JOIN shop_members m ON s.id = m.shop_id
       WHERE s.owner_id = ? OR (m.uid = ? AND m.is_active = 1)
       ORDER BY s.created_at ASC`,
      [req.user.uid, req.user.uid]
    );
    return res.json(rows);
  } catch (err) {
    return next(err);
  }
});

router.post('/', requireAuth, async (req, res, next) => {
  try {
    const {
      name,
      shopType,
      phoneNumber,
      address,
      defaultLowStockThreshold = 5,
      defaultCategories = [],
    } = req.body;

    if (!name || !shopType) {
      return res.status(400).json({ error: 'Shop name and type are required.' });
    }

    const shop = await withTransaction(async (tx) => {
      const shopId = uuidv4();
      await tx.query(
        `INSERT INTO shops (id, name, shop_type, owner_id, phone_number, address, default_low_stock_threshold)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          shopId,
          String(name).trim(),
          shopType,
          req.user.uid,
          phoneNumber || null,
          address || null,
          Number(defaultLowStockThreshold) || 5,
        ]
      );

      await tx.query(
        `INSERT INTO shop_members (shop_id, uid, role, is_active, email, phone_number)
         VALUES (?, ?, 'owner', 1, ?, ?)`,
        [shopId, req.user.uid, req.user.email || null, req.user.phoneNumber || null]
      );

      for (let i = 0; i < defaultCategories.length; i++) {
        await tx.query(
          'INSERT INTO categories (id, shop_id, name, sort_order) VALUES (?, ?, ?, ?)',
          [uuidv4(), shopId, String(defaultCategories[i]), i]
        );
      }

      await tx.query('UPDATE users SET active_shop_id = ? WHERE uid = ?', [
        shopId,
        req.user.uid,
      ]);

      const rows = await tx.query('SELECT * FROM shops WHERE id = ?', [shopId]);
      return rows[0];
    });

    return res.status(201).json(shop);
  } catch (err) {
    return next(err);
  }
});

router.put('/:shopId', requireAuth, requireShopRole(['owner']), async (req, res, next) => {
  try {
    const { name, shopType, phoneNumber, address, defaultLowStockThreshold } = req.body;
    await query(
      `UPDATE shops SET
        name = COALESCE(?, name),
        shop_type = COALESCE(?, shop_type),
        phone_number = COALESCE(?, phone_number),
        address = COALESCE(?, address),
        default_low_stock_threshold = COALESCE(?, default_low_stock_threshold)
       WHERE id = ?`,
      [
        name ?? null,
        shopType ?? null,
        phoneNumber ?? null,
        address ?? null,
        defaultLowStockThreshold ?? null,
        req.params.shopId,
      ]
    );
    const rows = await query('SELECT * FROM shops WHERE id = ?', [req.params.shopId]);
    return res.json(rows[0]);
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
