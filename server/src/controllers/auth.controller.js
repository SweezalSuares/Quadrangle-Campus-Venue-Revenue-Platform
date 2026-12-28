const crypto = require('crypto');
const User = require('../models/User');
const { generateToken } = require('../utils/generateToken');
const { sendVerificationEmail, sendPasswordResetEmail } = require('../services/email.service');

function createOneTimeToken() {
  const token = crypto.randomBytes(32).toString('hex');
  return { token, tokenHash: crypto.createHash('sha256').update(token).digest('hex') };
}

async function register(req, res, next) {
  try {
    const { name, email, password, role } = req.body;
    if (typeof name !== 'string' || typeof email !== 'string' || typeof password !== 'string' ||
        !name.trim() || !email.trim() || !password) {
      return res.status(400).json({ message: 'Name, email and password are required.' });
    }
    const normalizedEmail = email.trim().toLowerCase();
    const existing = await User.findOne({ email: normalizedEmail });
    if (existing) return res.status(409).json({ message: 'An account with that email already exists.' });

    const allowedRoles = ['external', 'club'];
    const finalRole = allowedRoles.includes(role) ? role : 'external';

    const { token, tokenHash } = createOneTimeToken();
    const user = await User.create({
      name: name.trim(),
      email: normalizedEmail,
      password,
      role: finalRole,
      emailVerified: false,
      emailVerificationTokenHash: tokenHash,
      emailVerificationExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });
    try {
      await sendVerificationEmail(user, token);
    } catch (err) {
      await user.deleteOne();
      throw err;
    }
    res.status(201).json({ message: 'Check your email for a verification link before logging in.' });
  } catch (err) {
    next(err);
  }
}

async function login(req, res, next) {
  try {
    const { email, password } = req.body;
    if (typeof email !== 'string' || !email.trim() || typeof password !== 'string' || !password) {
      return res.status(400).json({ message: 'Email and password are required.' });
    }

    const user = await User.findOne({ email: email.trim().toLowerCase() }).select('+password');
    if (!user) return res.status(401).json({ message: 'No account matches that email and password.' });

    const ok = await user.comparePassword(password);
    if (!ok) return res.status(401).json({ message: 'No account matches that email and password.' });
    if (user.emailVerified === false) {
      return res.status(403).json({ message: 'Verify your email address before logging in.' });
    }

    const token = generateToken(user);
    res.json({ token, user: user.toSafeObject() });
  } catch (err) {
    next(err);
  }
}

async function verifyEmail(req, res, next) {
  try {
    const { token } = req.body;
    if (typeof token !== 'string' || !token) {
      return res.status(400).json({ message: 'A verification token is required.' });
    }
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const user = await User.findOneAndUpdate({
      emailVerificationTokenHash: tokenHash,
      emailVerificationExpiresAt: { $gt: new Date() },
      emailVerified: false,
    }, {
      $set: { emailVerified: true },
      $unset: { emailVerificationTokenHash: 1, emailVerificationExpiresAt: 1 },
    }, { new: true });
    if (!user) return res.status(400).json({ message: 'This verification link is invalid or has expired.' });

    res.json({ message: 'Your email address is verified. You can now log in.' });
  } catch (err) {
    next(err);
  }
}

async function resendVerification(req, res, next) {
  try {
    const { email } = req.body;
    if (typeof email !== 'string' || !email.trim()) {
      return res.status(400).json({ message: 'Enter the email address for your account.' });
    }

    const user = await User.findOne({ email: email.trim().toLowerCase(), emailVerified: false });
    if (user) {
      const { token, tokenHash } = createOneTimeToken();
      user.emailVerificationTokenHash = tokenHash;
      user.emailVerificationExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
      await user.save();
      await sendVerificationEmail(user, token);
    }

    res.json({ message: 'If an unverified account exists for that email, a new verification link has been sent.' });
  } catch (err) {
    next(err);
  }
}

async function forgotPassword(req, res, next) {
  try {
    const { email } = req.body;
    if (typeof email !== 'string' || !email.trim()) {
      return res.status(400).json({ message: 'Enter the email address for your account.' });
    }
    const user = await User.findOne({
      email: email.trim().toLowerCase(),
      emailVerified: { $ne: false },
    });
    if (user) {
      const { token, tokenHash } = createOneTimeToken();
      user.passwordResetTokenHash = tokenHash;
      user.passwordResetExpiresAt = new Date(Date.now() + 60 * 60 * 1000);
      await user.save();
      try {
        await sendPasswordResetEmail(user, token);
      } catch (err) {
        user.passwordResetTokenHash = undefined;
        user.passwordResetExpiresAt = undefined;
        await user.save();
        throw err;
      }
    }
    res.json({ message: 'If an account exists for that email, a password reset link has been sent.' });
  } catch (err) {
    next(err);
  }
}

async function resetPassword(req, res, next) {
  try {
    const { token, password } = req.body;
    if (typeof token !== 'string' || !token || typeof password !== 'string' || password.length < 8) {
      return res.status(400).json({ message: 'A reset token and a password of at least 8 characters are required.' });
    }
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const user = await User.findOneAndUpdate({
      passwordResetTokenHash: tokenHash,
      passwordResetExpiresAt: { $gt: new Date() },
      emailVerified: true,
    }, {
      $unset: { passwordResetTokenHash: 1, passwordResetExpiresAt: 1 },
    }, { new: true });
    if (!user) return res.status(400).json({ message: 'This password reset link is invalid or has expired.' });

    user.password = password;
    await user.save();
    res.json({ message: 'Your password has been updated. You can now log in.' });
  } catch (err) {
    next(err);
  }
}

async function me(req, res) {
  res.json({ user: req.user.toSafeObject() });
}

module.exports = { register, login, verifyEmail, resendVerification, forgotPassword, resetPassword, me };
