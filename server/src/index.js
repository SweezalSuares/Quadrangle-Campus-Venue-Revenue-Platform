require('dotenv').config();
const path = require('path');
const express = require('express');
const cors = require('cors');
const morgan = require('morgan');

const { connectDB, closeDB, getConnectionStatus, isProductionEnv, redactMongoUri } = require('./config/db');
const { notFound, errorHandler } = require('./middleware/errorHandler');

const authRoutes = require('./routes/auth.routes');
const venueRoutes = require('./routes/venue.routes');
const bookingRoutes = require('./routes/booking.routes');
const notificationRoutes = require('./routes/notification.routes');
const analyticsRoutes = require('./routes/analytics.routes');
const userRoutes = require('./routes/user.routes');
const pricingRuleRoutes = require('./routes/pricingRule.routes');

const app = express();

app.use(cors({ origin: process.env.CLIENT_ORIGIN || '*' }));
app.use(express.json({ limit: '8mb' }));
app.use(morgan('dev'));

// ---- API routes ----
app.use('/api/auth', authRoutes);
app.use('/api/venues', venueRoutes);
app.use('/api/bookings', bookingRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/users', userRoutes);
app.use('/api/pricing-rules', pricingRuleRoutes);

app.get('/api/health', (req, res) => {
  const db = getConnectionStatus();
  const ok = db.readyState === 1;
  res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'degraded', time: new Date().toISOString(), db });
});

// ---- Static frontend (served from the same server for a one-port setup) ----
const clientDir = path.join(__dirname, '..', '..', 'client');
app.use(express.static(clientDir));
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  res.sendFile(path.join(clientDir, 'index.html'));
});

app.use(notFound);
app.use(errorHandler);

const PORT = process.env.PORT || 5000;

async function start() {
  try {
    if (isProductionEnv() && !(process.env.JWT_SECRET && process.env.JWT_SECRET.trim())) {
      throw new Error('JWT_SECRET is required in production.');
    }
    await connectDB();
    const server = app.listen(PORT, '0.0.0.0', () => {
      console.log(`[server] Quadrangle running on port ${PORT} (db mode: ${getConnectionStatus().mode})`);
    });

    let shuttingDown = false;
    const handleShutdown = (signal) => {
      if (shuttingDown) return;
      shuttingDown = true;
      console.log(`[server] ${signal} received, closing connections...`);
      server.close(async () => {
        try {
          await closeDB();
        } catch (err) {
          console.error('[server] shutdown error:', redactMongoUri(err.message));
        }
        process.exit(0);
      });
      setTimeout(() => process.exit(0), 5000).unref();
    };
    process.on('SIGINT', () => handleShutdown('SIGINT'));
    process.on('SIGTERM', () => handleShutdown('SIGTERM'));
  } catch (err) {
    console.error('[server] failed to start:', redactMongoUri(err.message));
    process.exit(1);
  }
}

start();

module.exports = app;
