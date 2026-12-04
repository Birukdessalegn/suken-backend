require('dotenv').config();

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const path = require('path');

const authRoutes = require('./src/routes/auth');
const shopRoutes = require('./src/routes/shops');
const inventoryRoutes = require('./src/routes/inventory');
const salesRoutes = require('./src/routes/sales');
const expensesRoutes = require('./src/routes/expenses');
const loansRoutes = require('./src/routes/loans');
const { teamRouter, userInvitationsRouter } = require('./src/routes/team');

const app = express();

app.use(helmet());
app.use(cors());
app.use(express.json({ limit: '2mb' }));

const uploadDir = process.env.UPLOAD_DIR || path.join(__dirname, 'uploads');
app.use('/uploads', express.static(uploadDir));

app.get('/api/health', (_, res) => {
  res.json({ ok: true, service: 'suken-beje-backend', time: new Date().toISOString() });
});

app.use('/api/auth', authRoutes);
app.use('/api/invitations', userInvitationsRouter);
app.use('/api/shops', shopRoutes);
app.use('/api/shops/:shopId', inventoryRoutes);
app.use('/api/shops/:shopId/sales', salesRoutes);
app.use('/api/shops/:shopId/expenses', expensesRoutes);
app.use('/api/shops/:shopId/loans', loansRoutes);
app.use('/api/shops/:shopId/team', teamRouter);

app.use((err, _req, res, _next) => {
  const status = err.status || 500;
  const message =
    status >= 500 && process.env.NODE_ENV === 'production'
      ? 'Internal server error. Please try again.'
      : err.message || 'Unexpected error.';
  if (status >= 500) {
    console.error('[API Error]', err);
  }
  res.status(status).json({ error: message });
});

const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log(`Suken Beje API listening on port ${port}`);
});
