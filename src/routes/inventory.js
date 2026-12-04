const express = require('express');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const { v4: uuidv4 } = require('uuid');
const { query, withTransaction } = require('../db');
const { requireAuth, requireShopRole } = require('../middleware/auth');

const router = express.Router({ mergeParams: true });

const uploadDir = process.env.UPLOAD_DIR || path.join(__dirname, '../../uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const upload = multer({
  limits: { fileSize: 5 * 1024 * 1024 },
  storage: multer.diskStorage({
    destination: (_, __, cb) => cb(null, uploadDir),
    filename: (_, file, cb) => {
      const ext = path.extname(file.originalname || '.jpg').replace(/[^a-zA-Z0-9.]/g, '');
      cb(null, `${uuidv4()}${ext || '.jpg'}`);
    },
  }),
});

function parseProductRow(row) {
  return {
    ...row,
    variants: typeof row.variants === 'string' ? JSON.parse(row.variants) : (row.variants || []),
    attributes:
      typeof row.attributes === 'string' ? JSON.parse(row.attributes) : (row.attributes || {}),
  };
}

// Categories
router.get('/categories', requireAuth, requireShopRole(), async (req, res, next) => {
  try {
    const rows = await query(
      'SELECT * FROM categories WHERE shop_id = ? ORDER BY sort_order ASC, name ASC',
      [req.params.shopId]
    );
    return res.json(rows);
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/categories',
  requireAuth,
  requireShopRole(['owner', 'inventory_manager']),
  async (req, res, next) => {
    try {
      const id = req.body.id || uuidv4();
      await query(
        'INSERT INTO categories (id, shop_id, name, sort_order) VALUES (?, ?, ?, ?)',
        [id, req.params.shopId, String(req.body.name || '').trim(), req.body.sortOrder || 0]
      );
      const rows = await query('SELECT * FROM categories WHERE id = ?', [id]);
      return res.status(201).json(rows[0]);
    } catch (err) {
      return next(err);
    }
  }
);

router.put(
  '/categories/:categoryId',
  requireAuth,
  requireShopRole(['owner', 'inventory_manager']),
  async (req, res, next) => {
    try {
      await query(
        'UPDATE categories SET name = ?, sort_order = COALESCE(?, sort_order) WHERE id = ? AND shop_id = ?',
        [
          String(req.body.name || '').trim(),
          req.body.sortOrder ?? null,
          req.params.categoryId,
          req.params.shopId,
        ]
      );
      const rows = await query('SELECT * FROM categories WHERE id = ?', [
        req.params.categoryId,
      ]);
      return res.json(rows[0]);
    } catch (err) {
      return next(err);
    }
  }
);

router.delete(
  '/categories/:categoryId',
  requireAuth,
  requireShopRole(['owner', 'inventory_manager']),
  async (req, res, next) => {
    try {
      await query('DELETE FROM categories WHERE id = ? AND shop_id = ?', [
        req.params.categoryId,
        req.params.shopId,
      ]);
      return res.json({ ok: true });
    } catch (err) {
      return next(err);
    }
  }
);

// Products
router.get('/products', requireAuth, requireShopRole(), async (req, res, next) => {
  try {
    const rows = await query(
      'SELECT * FROM products WHERE shop_id = ? ORDER BY name ASC',
      [req.params.shopId]
    );
    return res.json(rows.map(parseProductRow));
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/products',
  requireAuth,
  requireShopRole(['owner', 'inventory_manager']),
  async (req, res, next) => {
    try {
      const shopId = req.params.shopId;
      const p = req.body;
      const productId = p.id || uuidv4();
      const qty = Number(p.quantity || 0);

      const created = await withTransaction(async (tx) => {
        await tx.query(
          `INSERT INTO products (
            id, shop_id, name, sku, category_id, category_name, brand,
            cost_price_minor, selling_price_minor, quantity, min_stock, unit,
            image_url, barcode, variants, attributes, expiry_date
          ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [
            productId,
            shopId,
            String(p.name || '').trim(),
            p.sku || null,
            p.categoryId || '',
            p.categoryName || '',
            p.brand || null,
            Number(p.costPriceMinor || 0),
            Number(p.sellingPriceMinor || 0),
            qty,
            Number(p.minStock || 5),
            p.unit || 'pcs',
            p.imageUrl || null,
            p.barcode || null,
            JSON.stringify(p.variants || []),
            JSON.stringify(p.attributes || {}),
            p.expiryDate ? new Date(p.expiryDate) : null,
          ]
        );

        if (qty > 0) {
          await tx.query(
            `INSERT INTO stock_movements (
              id, shop_id, product_id, product_name, type, quantity_delta,
              previous_quantity, new_quantity, reason, actor_id
            ) VALUES (?,?,?,?,'initial',?,0,?,'Initial product creation',?)`,
            [uuidv4(), shopId, productId, String(p.name || '').trim(), qty, qty, req.user.uid]
          );
        }

        const rows = await tx.query('SELECT * FROM products WHERE id = ?', [productId]);
        return parseProductRow(rows[0]);
      });

      return res.status(201).json(created);
    } catch (err) {
      return next(err);
    }
  }
);

router.put(
  '/products/:productId',
  requireAuth,
  requireShopRole(['owner', 'inventory_manager']),
  async (req, res, next) => {
    try {
      const p = req.body;
      await query(
        `UPDATE products SET
          name = ?, sku = ?, category_id = ?, category_name = ?, brand = ?,
          cost_price_minor = ?, selling_price_minor = ?, min_stock = ?,
          unit = ?, image_url = ?, barcode = ?, variants = ?,
          attributes = ?, expiry_date = ?
         WHERE id = ? AND shop_id = ?`,
        [
          String(p.name || '').trim(),
          p.sku || null,
          p.categoryId || '',
          p.categoryName || '',
          p.brand || null,
          Number(p.costPriceMinor || 0),
          Number(p.sellingPriceMinor || 0),
          Number(p.minStock || 5),
          p.unit || 'pcs',
          p.imageUrl || null,
          p.barcode || null,
          JSON.stringify(p.variants || []),
          JSON.stringify(p.attributes || {}),
          p.expiryDate ? new Date(p.expiryDate) : null,
          req.params.productId,
          req.params.shopId,
        ]
      );
      const rows = await query('SELECT * FROM products WHERE id = ?', [req.params.productId]);
      return res.json(parseProductRow(rows[0]));
    } catch (err) {
      return next(err);
    }
  }
);

router.delete(
  '/products/:productId',
  requireAuth,
  requireShopRole(['owner', 'inventory_manager']),
  async (req, res, next) => {
    try {
      await query('DELETE FROM products WHERE id = ? AND shop_id = ?', [
        req.params.productId,
        req.params.shopId,
      ]);
      return res.json({ ok: true });
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/products/:productId/adjust-stock',
  requireAuth,
  requireShopRole(['owner', 'inventory_manager']),
  async (req, res, next) => {
    try {
      const shopId = req.params.shopId;
      const productId = req.params.productId;
      const delta = Number(req.body.quantityDelta || 0);
      const movementId = req.body.movementId || uuidv4();
      const type = req.body.type || 'adjustment';
      const reason = req.body.reason || null;

      await withTransaction(async (tx) => {
        const existingMov = await tx.query(
          'SELECT id FROM stock_movements WHERE id = ?',
          [movementId]
        );
        if (existingMov.length > 0) return;

        const prodRows = await tx.query(
          'SELECT name, quantity FROM products WHERE id = ? AND shop_id = ? FOR UPDATE',
          [productId, shopId]
        );
        if (prodRows.length === 0) {
          const err = new Error('Product not found.');
          err.status = 404;
          throw err;
        }
        const prevQty = Number(prodRows[0].quantity);
        const newQty = prevQty + delta;
        if (newQty < 0 && !req.body.allowNegativeOnSync) {
          const err = new Error('Stock quantity cannot become negative.');
          err.status = 400;
          throw err;
        }

        await tx.query('UPDATE products SET quantity = ? WHERE id = ? AND shop_id = ?', [
          newQty,
          productId,
          shopId,
        ]);

        await tx.query(
          `INSERT INTO stock_movements (
            id, shop_id, product_id, product_name, type, quantity_delta,
            previous_quantity, new_quantity, reason, actor_id
          ) VALUES (?,?,?,?,?,?,?,?,?,?)`,
          [
            movementId,
            shopId,
            productId,
            prodRows[0].name,
            type,
            delta,
            prevQty,
            newQty,
            reason,
            req.user.uid,
          ]
        );
      });

      return res.json({ ok: true });
    } catch (err) {
      return next(err);
    }
  }
);

router.get('/stock-movements', requireAuth, requireShopRole(), async (req, res, next) => {
  try {
    const productId = req.query.productId;
    const rows = productId
      ? await query(
          `SELECT * FROM stock_movements
           WHERE shop_id = ? AND product_id = ?
           ORDER BY created_at DESC LIMIT 100`,
          [req.params.shopId, productId]
        )
      : await query(
          `SELECT * FROM stock_movements
           WHERE shop_id = ?
           ORDER BY created_at DESC LIMIT 100`,
          [req.params.shopId]
        );
    return res.json(rows);
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/uploads/product-image',
  requireAuth,
  requireShopRole(['owner', 'inventory_manager']),
  upload.single('image'),
  (req, res) => {
    if (!req.file) {
      return res.status(400).json({ error: 'No image uploaded.' });
    }
    const baseUrl = `${req.protocol}://${req.get('host')}`;
    return res.json({ url: `${baseUrl}/uploads/${req.file.filename}` });
  }
);

module.exports = router;
