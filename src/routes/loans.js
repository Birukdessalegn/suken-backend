const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { query, withTransaction } = require('../db');
const { requireAuth, requireShopRole } = require('../middleware/auth');

const router = express.Router({ mergeParams: true });

router.get('/', requireAuth, requireShopRole(), async (req, res, next) => {
  try {
    const rows = await query(
      'SELECT * FROM loans WHERE shop_id = ? ORDER BY lent_at DESC LIMIT 100',
      [req.params.shopId]
    );
    return res.json(rows);
  } catch (err) {
    return next(err);
  }
});

router.post('/', requireAuth, requireShopRole(), async (req, res, next) => {
  try {
    const shopId = req.params.shopId;
    const {
      productId,
      quantity,
      agreedUnitPriceMinor,
      borrowerShopName,
      borrowerPhone = null,
      notes = null,
      lentByName = null,
    } = req.body;

    const qty = Number(quantity);
    if (!productId || qty <= 0 || !borrowerShopName) {
      return res.status(400).json({ error: 'Product, positive quantity, and neighbor shop name are required.' });
    }

    const loan = await withTransaction(async (tx) => {
      const prodRows = await tx.query(
        'SELECT * FROM products WHERE id = ? AND shop_id = ? FOR UPDATE',
        [productId, shopId]
      );
      if (prodRows.length === 0) {
        const err = new Error('Product not found.');
        err.status = 404;
        throw err;
      }
      const prod = prodRows[0];
      if (Number(prod.quantity) < qty) {
        const err = new Error(`Not enough stock available for ${prod.name}.`);
        err.status = 400;
        throw err;
      }

      const newQty = Number(prod.quantity) - qty;
      const unitPrice = Number(agreedUnitPriceMinor);
      const totalMinor = Math.round(qty * unitPrice);
      const loanId = uuidv4();

      await tx.query('UPDATE products SET quantity = ? WHERE id = ? AND shop_id = ?', [
        newQty,
        productId,
        shopId,
      ]);

      await tx.query(
        `INSERT INTO loans (
          id, shop_id, product_id, product_name, unit, quantity, cost_price_minor,
          agreed_unit_price_minor, agreed_total_minor, borrower_shop_name,
          borrower_phone, notes, status, lent_by, lent_by_name
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'lent',?,?)`,
        [
          loanId,
          shopId,
          prod.id,
          prod.name,
          prod.unit,
          qty,
          prod.cost_price_minor,
          unitPrice,
          totalMinor,
          String(borrowerShopName).trim(),
          borrowerPhone,
          notes,
          req.user.uid,
          lentByName,
        ]
      );

      await tx.query(
        `INSERT INTO stock_movements (
          id, shop_id, product_id, product_name, type, quantity_delta,
          previous_quantity, new_quantity, reason, actor_id
        ) VALUES (?,?,?,?,'adjustment',?,?,?,?,?)`,
        [
          uuidv4(),
          shopId,
          prod.id,
          prod.name,
          -qty,
          Number(prod.quantity),
          newQty,
          `Lent to ${String(borrowerShopName).trim()}`,
          req.user.uid,
        ]
      );

      const rows = await tx.query('SELECT * FROM loans WHERE id = ?', [loanId]);
      return rows[0];
    });

    return res.status(201).json(loan);
  } catch (err) {
    return next(err);
  }
});

router.post('/:loanId/mark-paid', requireAuth, requireShopRole(), async (req, res, next) => {
  try {
    const shopId = req.params.shopId;
    const loanId = req.params.loanId;
    const { paymentMethod = 'cash', actorName = null } = req.body;

    await withTransaction(async (tx) => {
      const loanRows = await tx.query(
        'SELECT * FROM loans WHERE id = ? AND shop_id = ? FOR UPDATE',
        [loanId, shopId]
      );
      if (loanRows.length === 0) {
        const err = new Error('Loan record not found.');
        err.status = 404;
        throw err;
      }
      const loan = loanRows[0];
      if (loan.status !== 'lent') {
        const err = new Error(`Loan is already ${loan.status}.`);
        err.status = 400;
        throw err;
      }

      const saleId = uuidv4();
      const receiptNumber = `LN-${String(Date.now()).slice(-6)}`;
      const totalRevenue = Number(loan.agreed_total_minor);
      const totalCogs = Math.round(Number(loan.cost_price_minor) * Number(loan.quantity));

      await tx.query(
        `INSERT INTO sales (
          id, shop_id, receipt_number, subtotal_minor, discount_minor,
          total_amount_minor, total_cogs_minor, gross_profit_minor,
          payment_method, customer_name, notes, sold_by, sold_by_name, status
        ) VALUES (?,?,?,?,0,?,?,?,?,?,?,?,?,'completed')`,
        [
          saleId,
          shopId,
          receiptNumber,
          totalRevenue,
          totalRevenue,
          totalCogs,
          totalRevenue - totalCogs,
          paymentMethod,
          loan.borrower_shop_name,
          `Neighbor loan settled (${loan.borrower_shop_name})`,
          req.user.uid,
          actorName,
        ]
      );

      await tx.query(
        `INSERT INTO sale_items (
          sale_id, product_id, product_name, unit, quantity, selling_price_minor, cost_price_minor
        ) VALUES (?,?,?,?,?,?,?)`,
        [
          saleId,
          loan.product_id,
          loan.product_name,
          loan.unit,
          loan.quantity,
          loan.agreed_unit_price_minor,
          loan.cost_price_minor,
        ]
      );

      await tx.query(
        `UPDATE loans SET
          status = 'paid', payment_method = ?, sale_id = ?, settled_at = NOW(3)
         WHERE id = ?`,
        [paymentMethod, saleId, loanId]
      );
    });

    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

router.post('/:loanId/mark-returned', requireAuth, requireShopRole(), async (req, res, next) => {
  try {
    const shopId = req.params.shopId;
    const loanId = req.params.loanId;

    await withTransaction(async (tx) => {
      const loanRows = await tx.query(
        'SELECT * FROM loans WHERE id = ? AND shop_id = ? FOR UPDATE',
        [loanId, shopId]
      );
      if (loanRows.length === 0) {
        const err = new Error('Loan record not found.');
        err.status = 404;
        throw err;
      }
      const loan = loanRows[0];
      if (loan.status !== 'lent') {
        const err = new Error(`Loan is already ${loan.status}.`);
        err.status = 400;
        throw err;
      }

      const prodRows = await tx.query(
        'SELECT quantity FROM products WHERE id = ? AND shop_id = ? FOR UPDATE',
        [loan.product_id, shopId]
      );
      if (prodRows.length > 0) {
        const prevQty = Number(prodRows[0].quantity);
        const newQty = prevQty + Number(loan.quantity);
        await tx.query('UPDATE products SET quantity = ? WHERE id = ? AND shop_id = ?', [
          newQty,
          loan.product_id,
          shopId,
        ]);
        await tx.query(
          `INSERT INTO stock_movements (
            id, shop_id, product_id, product_name, type, quantity_delta,
            previous_quantity, new_quantity, reason, actor_id
          ) VALUES (?,?,?,?,'return',?,?,?,?,?)`,
          [
            uuidv4(),
            shopId,
            loan.product_id,
            loan.product_name,
            Number(loan.quantity),
            prevQty,
            newQty,
            `Returned by ${loan.borrower_shop_name}`,
            req.user.uid,
          ]
        );
      }

      await tx.query(
        "UPDATE loans SET status = 'returned', settled_at = NOW(3) WHERE id = ?",
        [loanId]
      );
    });

    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
