const mongoose = require('mongoose');

async function connectDB() {
  const configuredUri = process.env.MONGO_URI && process.env.MONGO_URI.trim();
  const uri = configuredUri
    || (process.env.NODE_ENV !== 'production' ? 'mongodb://127.0.0.1:27017/quadrangle' : null);

  if (!uri) {
    throw new Error('MONGO_URI must be set in production');
  }

  mongoose.set('strictQuery', true);
  await mongoose.connect(uri);
  console.log('[db] connected');
}

module.exports = { connectDB };
