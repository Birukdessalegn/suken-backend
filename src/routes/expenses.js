const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { query, withTransaction } = require('../db');
const { requireAuth, requireShopRole } = require('../middleware/auth');

const router = express.Router({ mergeParams: true });

router.get('/', requireAuth, requireShopRole(['owner']), async (req, res, next) => {
  try {
    const rows = await query(
      'SELECT * FROM expenses WHERE shop_id = ? ORDER BY incurred_at DESC LIMIT 200',
      [req.params.shopId]
    );
    return res.json(rows);
  } catch (err) {
    return next(err);
  }
});

router.post('/', requireAuth, requireShopRole(['owner']), async (req, res, next) => {
  try {
    const e = req.body;
    const id = e.id || uuidv4();
    await query(
      `INSERT INTO expenses (id, shop_id, title, category, amount_minor, notes, incurred_at, recorded_by)
       VALUES (?,?,?,?,?,?,?,?)`,
      [
        id,
        req.params.shopId,
        String(e.title || '').trim(),
        e.category || 'Rent',
        Number(e.amountMinor || 0),
        e.notes || null,
        e.incurredAt ? new Date(e.incurredAt) : new Date(),
        req.user.uid,
      ]
    );
    const rows = await query('SELECT * FROM expenses WHERE id = ?', [id]);
    return res.status(201).json(rows[0]);
  } catch (err) {
    return next(err);
  }
});

router.put('/:expenseId', requireAuth, requireShopRole(['owner']), async (req, res, next) => {
  try {
    const e = req.body;
    await query(
      `UPDATE expenses SET
        title = ?, category = ?, amount_minor = ?, notes = ?, incurred_at = ?
       WHERE id = ? AND shop_id = ?`,
      [
        String(e.title || '').trim(),
        e.category || 'Rent',
        Number(e.amountMinor || 0),
        e.notes || null,
        e.incurredAt ? new Date(e.incurredAt) : new Date(),
        req.params.expenseId,
        req.params.shopId,
      ]
    );
    const rows = await query('SELECT * FROM expenses WHERE id = ?', [req.params.expenseId]);
    return res.json(rows[0]);
  } catch (err) {
    return next(err);
  }
});

router.delete('/:expenseId', requireAuth, requireShopRole(['owner']), async (req, res, next) => {
  try {
    await query('DELETE FROM expenses WHERE id = ? AND shop_id = ?', [
      req.params.expenseId,
      req.params.shopId,
    ]);
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

// Monthly Expense Reminders
router.get('/reminders', requireAuth, requireShopRole(['owner']), async (req, res, next) => {
  try {
    const rows = await query(
      'SELECT * FROM expense_reminders WHERE shop_id = ? ORDER BY next_due_date ASC',
      [req.params.shopId]
    );
    return res.json(
      rows.map((r) => ({ ...r, is_active: Boolean(r.is_active) }))
    );
  } catch (err) {
    return next(err);
  }
});

router.post('/reminders', requireAuth, requireShopRole(['owner']), async (req, res, next) => {
  try {
    const r = req.body;
    const id = r.id || uuidv4();
    await query(
      `INSERT INTO expense_reminders (
        id, shop_id, title, category, amount_minor, day_of_month, next_due_date, is_active, last_paid_year_month
      ) VALUES (?,?,?,?,?,?,?,?,?)
      ON DUPLICATE KEY UPDATE
        title = VALUES(title),
        category = VALUES(category),
        amount_minor = VALUES(amount_minor),
        day_of_month = VALUES(day_of_month),
        next_due_date = VALUES(next_due_date),
        is_active = VALUES(is_active)`,
      [
        id,
        req.params.shopId,
        String(r.title || '').trim(),
        r.category || 'Rent',
        Number(r.amountMinor || 0),
        Number(r.dayOfMonth || 1),
        r.nextDueDate,
        r.isActive !== false ? 1 : 0,
        r.lastPaidYearMonth || null,
      ]
    );
    const rows = await query('SELECT * FROM expense_reminders WHERE id = ?', [id]);
    return res.status(201).json({ ...rows[0], is_active: Boolean(rows[0].is_active) });
  } catch (err) {
    return next(err);
  }
});

router.delete('/reminders/:reminderId', requireAuth, requireShopRole(['owner']), async (req, res, next) => {
  try {
    await query('DELETE FROM expense_reminders WHERE id = ? AND shop_id = ?', [
      req.params.reminderId,
      req.params.shopId,
    ]);
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

router.post('/reminders/:reminderId/mark-paid', requireAuth, requireShopRole(['owner']), async (req, res, next) => {
  try {
    const { yearMonth, nextDueDate } = req.body;
    await withTransaction(async (tx) => {
      const remRows = await tx.query(
        'SELECT * FROM expense_reminders WHERE id = ? AND shop_id = ? FOR UPDATE',
        [req.params.reminderId, req.params.shopId]
      );
      if (remRows.length === 0) {
        const err = new Error('Reminder not found.');
        err.status = 404;
        throw err;
      }
      const rem = remRows[0];

      await tx.query(
        `INSERT INTO expenses (id, shop_id, title, category, amount_minor, notes, incurred_at, recorded_by)
         VALUES (?,?,?,?,?,?,NOW(3),?)`,
        [
          uuidv4(),
          req.params.shopId,
          rem.title,
          rem.category,
          rem.amount_minor,
          `Monthly bill (${yearMonth})`,
          req.user.uid,
        ]
      );

      await tx.query(
        `UPDATE expense_reminders SET
          last_paid_year_month = ?,
          next_due_date = ?
         WHERE id = ? AND shop_id = ?`,
        [yearMonth, nextDueDate, req.params.reminderId, req.params.shopId]
      );
    });
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
