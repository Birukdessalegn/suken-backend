const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { query, withTransaction } = require('../db');
const { requireAuth, requireShopRole } = require('../middleware/auth');

const router = express.Router({ mergeParams: true });

router.get('/', requireAuth, requireShopRole(), async (req, res, next) => {
  try {
    const sales = await query(
      'SELECT * FROM sales WHERE shop_id = ? ORDER BY created_at DESC LIMIT 100',
      [req.params.shopId]
    );
    const saleIds = sales.map((s) => s.id);
    const itemsBySale = {};
    if (saleIds.length > 0) {
      const placeholders = saleIds.map(() => '?').join(',');
      const items = await query(
        `SELECT * FROM sale_items WHERE sale_id IN (${placeholders})`,
        saleIds
      );
      for (const item of items) {
        itemsBySale[item.sale_id] = itemsBySale[item.sale_id] || [];
        itemsBySale[item.sale_id].push(item);
      }
    }
    return res.json(sales.map((s) => ({ ...s, items: itemsBySale[s.id] || [] })));
  } catch (err) {
    return next(err);
  }
});

router.post('/checkout', requireAuth, requireShopRole(), async (req, res, next) => {
  try {
    const shopId = req.params.shopId;
    const {
      id: clientSaleId,
      receiptNumber: clientReceipt,
      items = [],
      discountMinor = 0,
      paymentMethod = 'cash',
      customerName = null,
      notes = null,
      soldByName = null,
      allowNegativeOnSync = false,
    } = req.body;

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Cannot checkout with an empty cart.' });
    }

    const saleId = clientSaleId || uuidv4();
    const receiptNumber =
      clientReceipt || `SB-${String(Date.now()).slice(-6)}`;

    const created = await withTransaction(async (tx) => {
      const existing = await tx.query('SELECT * FROM sales WHERE id = ?', [saleId]);
      if (existing.length > 0) {
        const existingItems = await tx.query(
          'SELECT * FROM sale_items WHERE sale_id = ?',
          [saleId]
        );
        return { ...existing[0], items: existingItems };
      }

      let subtotalMinor = 0;
      let totalCogsMinor = 0;
      const resolvedItems = [];

      for (const item of items) {
        const prodRows = await tx.query(
          'SELECT * FROM products WHERE id = ? AND shop_id = ? FOR UPDATE',
          [item.productId, shopId]
        );
        if (prodRows.length === 0) {
          const err = new Error(`Product not found: ${item.productName || item.productId}`);
          err.status = 400;
          throw err;
        }
        const prod = prodRows[0];
        const qty = Number(item.quantity);
        if (Number(prod.quantity) < qty && !allowNegativeOnSync) {
          const err = new Error(`Not enough stock available for ${prod.name}`);
          err.status = 400;
          throw err;
        }

        const selling = Number(prod.selling_price_minor);
        const cost = Number(prod.cost_price_minor);
        subtotalMinor += Math.round(selling * qty);
        totalCogsMinor += Math.round(cost * qty);

        resolvedItems.push({
          productId: prod.id,
          productName: prod.name,
          unit: prod.unit,
          quantity: qty,
          sellingPriceMinor: selling,
          costPriceMinor: cost,
          prevQty: Number(prod.quantity),
          newQty: Number(prod.quantity) - qty,
        });
      }

      const clampedDiscount = Math.max(0, Math.min(Number(discountMinor || 0), subtotalMinor));
      const totalAmountMinor = subtotalMinor - clampedDiscount;
      const grossProfitMinor = totalAmountMinor - totalCogsMinor;

      await tx.query(
        `INSERT INTO sales (
          id, shop_id, receipt_number, subtotal_minor, discount_minor,
          total_amount_minor, total_cogs_minor, gross_profit_minor,
          payment_method, customer_name, notes, sold_by, sold_by_name, status
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'completed')`,
        [
          saleId,
          shopId,
          receiptNumber,
          subtotalMinor,
          clampedDiscount,
          totalAmountMinor,
          totalCogsMinor,
          grossProfitMinor,
          paymentMethod,
          customerName,
          notes,
          req.user.uid,
          soldByName,
        ]
      );

      for (const ri of resolvedItems) {
        await tx.query(
          `INSERT INTO sale_items (
            sale_id, product_id, product_name, unit, quantity, selling_price_minor, cost_price_minor
          ) VALUES (?,?,?,?,?,?,?)`,
          [
            saleId,
            ri.productId,
            ri.productName,
            ri.unit,
            ri.quantity,
            ri.sellingPriceMinor,
            ri.costPriceMinor,
          ]
        );

        await tx.query('UPDATE products SET quantity = ? WHERE id = ? AND shop_id = ?', [
          ri.newQty,
          ri.productId,
          shopId,
        ]);

        await tx.query(
          `INSERT INTO stock_movements (
            id, shop_id, product_id, product_name, type, quantity_delta,
            previous_quantity, new_quantity, reason, actor_id
          ) VALUES (?,?,?,?,'sale',?,?,?,?,?)`,
          [
            `${saleId}_${ri.productId}`,
            shopId,
            ri.productId,
            ri.productName,
            -ri.quantity,
            ri.prevQty,
            ri.newQty,
            `Sale ${receiptNumber}`,
            req.user.uid,
          ]
        );
      }

      const saleRows = await tx.query('SELECT * FROM sales WHERE id = ?', [saleId]);
      return { ...saleRows[0], items: resolvedItems };
    });

    return res.status(201).json(created);
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/:saleId/refund',
  requireAuth,
  requireShopRole(['owner']),
  async (req, res, next) => {
    try {
      const shopId = req.params.shopId;
      const saleId = req.params.saleId;

      await withTransaction(async (tx) => {
        const saleRows = await tx.query(
          'SELECT * FROM sales WHERE id = ? AND shop_id = ? FOR UPDATE',
          [saleId, shopId]
        );
        if (saleRows.length === 0) {
          const err = new Error('Sale not found.');
          err.status = 404;
          throw err;
        }
        if (saleRows[0].status === 'refunded') {
          const err = new Error('Sale has already been refunded.');
          err.status = 400;
          throw err;
        }

        const items = await tx.query('SELECT * FROM sale_items WHERE sale_id = ?', [
          saleId,
        ]);

        await tx.query("UPDATE sales SET status = 'refunded' WHERE id = ?", [saleId]);

        for (const item of items) {
          const prodRows = await tx.query(
            'SELECT quantity FROM products WHERE id = ? AND shop_id = ? FOR UPDATE',
            [item.product_id, shopId]
          );
          if (prodRows.length === 0) continue;
          const prevQty = Number(prodRows[0].quantity);
          const newQty = prevQty + Number(item.quantity);

          await tx.query('UPDATE products SET quantity = ? WHERE id = ? AND shop_id = ?', [
            newQty,
            item.product_id,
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
              item.product_id,
              item.product_name,
              Number(item.quantity),
              prevQty,
              newQty,
              `Refund ${saleRows[0].receipt_number}`,
              req.user.uid,
            ]
          );
        }
      });

      return res.json({ ok: true });
    } catch (err) {
      return next(err);
    }
  }
);

module.exports = router;
