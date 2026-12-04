const jwt = require('jsonwebtoken');
const { query } = require('../db');

function signAccessToken(user) {
  return jwt.sign(
    {
      uid: user.uid,
      email: user.email || null,
      phoneNumber: user.phone_number || null,
    },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '30d' }
  );
}

function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : null;
  if (!token) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.user = decoded;
    return next();
  } catch (_) {
    return res.status(401).json({ error: 'Session expired. Please sign in again.' });
  }
}

function requireShopRole(allowedRoles = null) {
  return async (req, res, next) => {
    try {
      const shopId = req.params.shopId;
      const uid = req.user?.uid;
      if (!shopId || !uid) {
        return res.status(400).json({ error: 'Missing shop or user context.' });
      }

      const shopRows = await query('SELECT owner_id FROM shops WHERE id = ?', [shopId]);
      if (shopRows.length === 0) {
        return res.status(404).json({ error: 'Shop not found.' });
      }

      if (shopRows[0].owner_id === uid) {
        req.shopRole = 'owner';
        return next();
      }

      const memRows = await query(
        'SELECT role, is_active FROM shop_members WHERE shop_id = ? AND uid = ?',
        [shopId, uid]
      );
      if (memRows.length === 0 || !memRows[0].is_active) {
        return res.status(403).json({ error: 'You do not have access to this shop.' });
      }

      const role = memRows[0].role;
      if (allowedRoles && !allowedRoles.includes(role)) {
        return res.status(403).json({ error: 'You do not have permission for this action.' });
      }

      req.shopRole = role;
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

module.exports = { signAccessToken, requireAuth, requireShopRole };
