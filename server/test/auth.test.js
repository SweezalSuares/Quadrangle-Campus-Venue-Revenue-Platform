const assert = require('assert');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const emailService = require('../src/services/email.service');

async function invoke(handler, body) {
  const result = { statusCode: 200, body: null, error: null };
  const res = {
    status(code) {
      result.statusCode = code;
      return this;
    },
    json(payload) {
      result.body = payload;
      return this;
    },
  };
  await handler({ body }, res, (error) => { result.error = error; });
  if (result.error) throw result.error;
  return result;
}

async function run() {
  const originalFetch = global.fetch;
  const envKeys = ['CLIENT_ORIGIN', 'RENDER_EXTERNAL_URL', 'BREVO_API_KEY', 'BREVO_SENDER_EMAIL'];
  const originalEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
  let sentEmail;
  try {
    process.env.CLIENT_ORIGIN = 'http://localhost:5000';
    process.env.RENDER_EXTERNAL_URL = 'https://quadrangle-campus-venue-revenue-platform.onrender.com';
    process.env.BREVO_API_KEY = 'test-key';
    process.env.BREVO_SENDER_EMAIL = 'test@example.com';
    global.fetch = async (_url, options) => {
      sentEmail = JSON.parse(options.body);
      return { ok: true, status: 201 };
    };
    await emailService.sendVerificationEmail(
      { name: 'Test User', email: 'test@example.com' },
      'test-verification-token'
    );
    assert.ok(sentEmail.htmlContent.includes(
      'https://quadrangle-campus-venue-revenue-platform.onrender.com/?verifyEmail=test-verification-token'
    ));
    console.log('  ok - Render verification links use the public service URL instead of localhost');
  } finally {
    global.fetch = originalFetch;
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }

  const mongoServer = await MongoMemoryServer.create();
  const originalSendVerificationEmail = emailService.sendVerificationEmail;
  const originalSendPasswordResetEmail = emailService.sendPasswordResetEmail;
  let verificationToken;
  let resetToken;

  try {
    process.env.JWT_SECRET = 'test-secret-for-auth-flow';
    await mongoose.connect(mongoServer.getUri());
    emailService.sendVerificationEmail = async (_user, token) => { verificationToken = token; };
    emailService.sendPasswordResetEmail = async (_user, token) => { resetToken = token; };
    const auth = require('../src/controllers/auth.controller');

    const registration = await invoke(auth.register, {
      name: 'Test User',
      email: 'test@example.com',
      password: 'strong-password',
      role: 'admin',
    });
    assert.strictEqual(registration.statusCode, 201);
    assert.strictEqual(registration.body.token, undefined);
    const User = require('../src/models/User');
    let user = await User.findOne({ email: 'test@example.com' });
    assert.strictEqual(user.emailVerified, false);
    assert.strictEqual(user.role, 'external');

    const blockedLogin = await invoke(auth.login, { email: 'test@example.com', password: 'strong-password' });
    assert.strictEqual(blockedLogin.statusCode, 403);

    const firstVerificationToken = verificationToken;
    const resent = await invoke(auth.resendVerification, { email: 'test@example.com' });
    assert.strictEqual(resent.statusCode, 200);
    assert.notStrictEqual(verificationToken, firstVerificationToken);
    const expiredLink = await invoke(auth.verifyEmail, { token: firstVerificationToken });
    assert.strictEqual(expiredLink.statusCode, 400);

    const verified = await invoke(auth.verifyEmail, { token: verificationToken });
    assert.strictEqual(verified.statusCode, 200);
    const replayedVerification = await invoke(auth.verifyEmail, { token: verificationToken });
    assert.strictEqual(replayedVerification.statusCode, 400);

    const login = await invoke(auth.login, { email: 'test@example.com', password: 'strong-password' });
    assert.ok(login.body.token);

    const resetRequested = await invoke(auth.forgotPassword, { email: 'test@example.com' });
    assert.strictEqual(resetRequested.statusCode, 200);
    const reset = await invoke(auth.resetPassword, { token: resetToken, password: 'another-password' });
    assert.strictEqual(reset.statusCode, 200);
    const replayedReset = await invoke(auth.resetPassword, { token: resetToken, password: 'third-password' });
    assert.strictEqual(replayedReset.statusCode, 400);

    const oldPasswordLogin = await invoke(auth.login, { email: 'test@example.com', password: 'strong-password' });
    assert.strictEqual(oldPasswordLogin.statusCode, 401);
    const newPasswordLogin = await invoke(auth.login, { email: 'test@example.com', password: 'another-password' });
    assert.ok(newPasswordLogin.body.token);

    await User.collection.insertOne({
      name: 'Legacy Verified User',
      email: 'legacy@example.com',
      password: 'legacy-hash',
      role: 'external',
    });
    const legacyReset = await invoke(auth.forgotPassword, { email: 'legacy@example.com' });
    assert.strictEqual(legacyReset.statusCode, 200);
    assert.ok(resetToken);
    console.log('  ok - password reset emails are sent for legacy verified accounts without emailVerified');
    console.log('  ok - registration verification and one-time password reset flow');
  } finally {
    emailService.sendVerificationEmail = originalSendVerificationEmail;
    emailService.sendPasswordResetEmail = originalSendPasswordResetEmail;
    await mongoose.disconnect();
    await mongoServer.stop();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
