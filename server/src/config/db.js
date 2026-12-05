const mongoose = require('mongoose');

const LOCAL_MONGO_URI = 'mongodb://127.0.0.1:27017/quadrangle';
const LOCAL_URI_PATTERN = /^mongodb(?:\+srv)?:\/\/(?:127\.0\.0\.1|localhost)(?::|\/|$)/i;

function isProductionEnv() {
  return process.env.NODE_ENV === 'production' || Boolean(process.env.RENDER);
}

function redactMongoUri(message) {
  return String(message || 'Unknown database error').replace(/mongodb(?:\+srv)?:\/\/\S+/gi, '[redacted-uri]');
}

let listenersAttached = false;

async function connectDB() {
  const isProduction = isProductionEnv();
  const configuredUri = process.env.MONGO_URI && process.env.MONGO_URI.trim();
  const uri = configuredUri || (!isProduction ? LOCAL_MONGO_URI : null);

  if (!uri) {
    throw new Error('MONGO_URI is required in production. Set it to your MongoDB Atlas connection string.');
  }

  if (isProduction && LOCAL_URI_PATTERN.test(uri)) {
    throw new Error('MONGO_URI cannot point to localhost or 127.0.0.1 in production. Use your MongoDB Atlas URI.');
  }

  mongoose.set('strictQuery', true);

  if (!listenersAttached) {
    mongoose.connection.on('error', (err) => {
      console.error('[db] connection error:', redactMongoUri(err.message));
    });
    listenersAttached = true;
  }

  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
    console.log(`[db] connected (${isProduction ? 'production' : 'development'})`);
  } catch (err) {
    throw new Error(`MongoDB connection failed: ${redactMongoUri(err.message)}`);
  }
}

module.exports = { connectDB, isProductionEnv, redactMongoUri };
