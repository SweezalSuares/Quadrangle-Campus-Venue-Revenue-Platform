const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const DEFAULT_DB_NAME = 'quadrangle';
const LOCAL_MONGO_URI = `mongodb://127.0.0.1:27017/${DEFAULT_DB_NAME}`;
const DATA_DIR = path.resolve(__dirname, '..', '..', 'data');
const STORE_SNAPSHOT_PATH = path.join(DATA_DIR, 'quadrangle-store.json');
const PLACEHOLDER_URIS = new Set(['MY_MONGO_URI', 'MY_MONGODB_URI']);
const SNAPSHOT_DEBOUNCE_MS = 150;
const WRITE_QUERY_OPS = [
  'findOneAndUpdate',
  'findOneAndDelete',
  'findOneAndReplace',
  'updateOne',
  'updateMany',
  'deleteOne',
  'deleteMany',
];

const DEMO_USERS = [
  { name: 'Campus Admin', email: 'admin@christuniversity.in', password: 'admin123', role: 'admin', emailVerified: true },
];
const LEGACY_DEMO_EMAILS = [
  'manager@christuniversity.in',
  'club@christuniversity.in',
  'client@example.com',
];

const { EJSON } = mongoose.mongo.BSON;

let mongoServer = null;
let connectPromise = null;
let connectionMode = 'disconnected'; // 'external' | 'local' | 'embedded' | 'disconnected'
let listenersAttached = false;
let isRestoringOrSeeding = false;
let snapshotDirty = false;
let snapshotTimer = null;
let snapshotQueue = Promise.resolve();

function isProductionEnv() {
  return process.env.NODE_ENV === 'production' || Boolean(process.env.RENDER);
}

function redactMongoUri(message) {
  return String(message || 'Unknown database error').replace(/mongodb(?:\+srv)?:\/\/\S+/gi, '[redacted-uri]');
}

function resolveMongoUri() {
  const candidates = [process.env.MONGO_URI, process.env.MONGODB_URI];
  for (const raw of candidates) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed || PLACEHOLDER_URIS.has(trimmed)) continue;
    return trimmed;
  }
  return null;
}

function getModels() {
  return {
    User: require('../models/User'),
    Venue: require('../models/Venue'),
    Booking: require('../models/Booking'),
    Notification: require('../models/Notification'),
    PricingRule: require('../models/PricingRule'),
  };
}

function readSnapshot() {
  try {
    if (!fs.existsSync(STORE_SNAPSHOT_PATH)) return null;
    const raw = fs.readFileSync(STORE_SNAPSHOT_PATH, 'utf8');
    if (!raw || !raw.trim()) return null;
    const parsed = EJSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const hasData = ['users', 'venues', 'bookings', 'notifications', 'pricingRules'].some(
      (key) => Array.isArray(parsed[key]) && parsed[key].length > 0
    );
    return hasData ? parsed : null;
  } catch (err) {
    console.warn('[db] could not read snapshot file, ignoring:', err.message);
    return null;
  }
}

async function writeSnapshotNow() {
  if (connectionMode !== 'embedded' || mongoose.connection.readyState !== 1) return;

  const { User, Venue, Booking, Notification, PricingRule } = getModels();
  const [users, venues, bookings, notifications, pricingRules] = await Promise.all([
    User.collection.find({}).toArray(),
    Venue.collection.find({}).toArray(),
    Booking.collection.find({}).toArray(),
    Notification.collection.find({}).toArray(),
    PricingRule.collection.find({}).toArray(),
  ]);

  const payload = {
    version: 1,
    savedAt: new Date(),
    users,
    venues,
    bookings,
    notifications,
    pricingRules,
  };

  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tmpPath = `${STORE_SNAPSHOT_PATH}.tmp`;
    fs.writeFileSync(tmpPath, EJSON.stringify(payload, { relaxed: false }), 'utf8');
    fs.renameSync(tmpPath, STORE_SNAPSHOT_PATH);
  } catch (err) {
    console.error('[db] snapshot write error:', err.message);
  }
}

function flushSnapshot() {
  if (snapshotTimer) {
    clearTimeout(snapshotTimer);
    snapshotTimer = null;
  }
  if (!snapshotDirty || connectionMode !== 'embedded' || mongoose.connection.readyState !== 1) {
    return snapshotQueue;
  }
  snapshotDirty = false;
  snapshotQueue = snapshotQueue
    .then(() => writeSnapshotNow())
    .catch((err) => {
      console.error('[db] snapshot flush error:', err.message);
    });
  return snapshotQueue;
}

function scheduleSnapshot() {
  if (connectionMode !== 'embedded' || isRestoringOrSeeding) return;
  snapshotDirty = true;
  if (snapshotTimer) clearTimeout(snapshotTimer);
  snapshotTimer = setTimeout(() => {
    snapshotTimer = null;
    flushSnapshot();
  }, SNAPSHOT_DEBOUNCE_MS);
  if (typeof snapshotTimer.unref === 'function') {
    snapshotTimer.unref();
  }
}

function snapshotPlugin(schema) {
  schema.post('save', scheduleSnapshot);
  schema.post('insertMany', scheduleSnapshot);
  schema.post('deleteOne', { document: true, query: false }, scheduleSnapshot);
  for (const op of WRITE_QUERY_OPS) {
    schema.post(op, scheduleSnapshot);
  }
}

// Register before models are compiled so every Mongoose write updates the embedded snapshot.
mongoose.plugin(snapshotPlugin);

function attachConnectionListeners() {
  if (listenersAttached) return;
  mongoose.connection.on('error', (err) => {
    if (connectionMode === 'disconnected') return;
    console.error('[db] connection error:', redactMongoUri(err.message));
  });
  mongoose.connection.on('disconnected', () => {
    if (connectionMode === 'disconnected') return;
    console.warn('[db] MongoDB disconnected');
  });
  mongoose.connection.on('reconnected', () => {
    console.log('[db] MongoDB reconnected');
  });
  listenersAttached = true;
}

async function restoreCollection(Model, docs) {
  if (!Array.isArray(docs) || docs.length === 0) return;
  await Model.collection.insertMany(docs, { ordered: false });
}

async function seedIfEmpty() {
  const { User, Venue, Booking, Notification, PricingRule } = getModels();
  isRestoringOrSeeding = true;
  let wroteData = false;

  try {
    const userCount = await User.countDocuments();
    if (userCount === 0) {
      const snapshot = connectionMode === 'embedded' ? readSnapshot() : null;
      if (snapshot) {
        await Promise.all([
          restoreCollection(User, snapshot.users),
          restoreCollection(Venue, snapshot.venues),
          restoreCollection(Booking, snapshot.bookings),
          restoreCollection(Notification, snapshot.notifications),
          restoreCollection(PricingRule, snapshot.pricingRules),
        ]);
        console.log('[db] restored embedded MongoDB state from data/quadrangle-store.json');
      } else {
        for (const demoUser of DEMO_USERS) {
          const existing = await User.findOne({ email: demoUser.email });
          if (!existing) {
            await User.create(demoUser);
          }
        }
        console.log('[db] seeded the campus admin into the empty database');
        wroteData = true;
      }
    }

    const removedLegacyUsers = await User.deleteMany({ email: { $in: LEGACY_DEMO_EMAILS } });
    if (removedLegacyUsers.deletedCount > 0) {
      console.log(`[db] removed ${removedLegacyUsers.deletedCount} legacy demo account(s)`);
      wroteData = true;
    }

    const adminExists = await User.exists({ email: DEMO_USERS[0].email });
    if (!adminExists) {
      await User.create(DEMO_USERS[0]);
      wroteData = true;
    }

    const hasPricingRule = await PricingRule.exists({ key: 'default' });
    if (!hasPricingRule) {
      await PricingRule.create({ key: 'default' });
      wroteData = true;
    }
  } finally {
    isRestoringOrSeeding = false;
  }

  if (connectionMode === 'embedded' && (wroteData || !fs.existsSync(STORE_SNAPSHOT_PATH))) {
    snapshotDirty = true;
    await flushSnapshot();
  }
}

async function establishConnection() {
  mongoose.set('strictQuery', true);
  attachConnectionListeners();

  const failureReasons = [];
  const envUri = resolveMongoUri();

  // 1. Try configured external/local MongoDB URI (MONGO_URI or MONGODB_URI)
  if (envUri) {
    try {
      await mongoose.connect(envUri, { serverSelectionTimeoutMS: 5000 });
      connectionMode = /^mongodb(?:\+srv)?:\/\/(?:127\.0\.0\.1|localhost)(?::|\/|$)/i.test(envUri)
        ? 'local'
        : 'external';
      console.log(`[db] connected via configured URI (${connectionMode})`);
      return;
    } catch (err) {
      const reason = redactMongoUri(err.message);
      failureReasons.push(`configured URI: ${reason}`);
      console.warn(`[db] configured MONGO_URI/MONGODB_URI unreachable, falling back: ${reason}`);
      if (mongoose.connection.readyState !== 0) {
        await mongoose.disconnect().catch(() => {});
      }
    }
  }

  // 2. Try local MongoDB server briefly (unless already attempted above)
  if (envUri !== LOCAL_MONGO_URI) {
    try {
      await mongoose.connect(LOCAL_MONGO_URI, { serverSelectionTimeoutMS: 1200 });
      connectionMode = 'local';
      console.log('[db] connected to local MongoDB (127.0.0.1:27017)');
      return;
    } catch (err) {
      failureReasons.push(`local MongoDB: ${redactMongoUri(err.message)}`);
      if (mongoose.connection.readyState !== 0) {
        await mongoose.disconnect().catch(() => {});
      }
    }
  }

  // 3. Fallback to embedded MongoMemoryServer synced with data/quadrangle-store.json
  try {
    const { MongoMemoryServer } = require('mongodb-memory-server');
    if (!mongoServer) {
      mongoServer = await MongoMemoryServer.create({
        instance: { dbName: DEFAULT_DB_NAME },
      });
    }
    const memUri = mongoServer.getUri(DEFAULT_DB_NAME);
    await mongoose.connect(memUri);
    connectionMode = 'embedded';
    console.log(`[db] connected to embedded MongoDB server (${DEFAULT_DB_NAME}) with snapshot persistence`);
    return;
  } catch (err) {
    failureReasons.push(`embedded MongoDB: ${redactMongoUri(err.message)}`);
    if (mongoServer) {
      await mongoServer.stop().catch(() => {});
      mongoServer = null;
    }
  }

  connectionMode = 'disconnected';
  throw new Error(`MongoDB connection failed (${failureReasons.join(' | ')})`);
}

async function connectDB() {
  if (mongoose.connection.readyState === 1) return;
  if (!connectPromise) {
    connectPromise = (async () => {
      try {
        await establishConnection();
        await seedIfEmpty();
      } catch (err) {
        connectPromise = null;
        throw err;
      }
    })();
  }
  return connectPromise;
}

function getConnectionStatus() {
  const readyState = mongoose.connection.readyState;
  const states = ['disconnected', 'connected', 'connecting', 'disconnecting'];
  return {
    state: states[readyState] || 'unknown',
    readyState,
    mode: connectionMode,
    snapshotPersistence: connectionMode === 'embedded',
  };
}

async function closeDB() {
  await flushSnapshot();
  connectionMode = 'disconnected';
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
  if (mongoServer) {
    await mongoServer.stop();
    mongoServer = null;
  }
  connectPromise = null;
}

module.exports = {
  DEMO_USERS,
  LEGACY_DEMO_EMAILS,
  connectDB,
  closeDB,
  flushSnapshot,
  getConnectionStatus,
  isProductionEnv,
  redactMongoUri,
  resolveMongoUri,
};
