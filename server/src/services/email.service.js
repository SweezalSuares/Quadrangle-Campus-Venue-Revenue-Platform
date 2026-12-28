const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';

function getClientOrigin() {
  const configuredOrigin = process.env.CLIENT_ORIGIN && process.env.CLIENT_ORIGIN.trim();
  const renderOrigin = process.env.RENDER_EXTERNAL_URL && process.env.RENDER_EXTERNAL_URL.trim();

  if (configuredOrigin) {
    const configuredUrl = new URL(configuredOrigin);
    const configuredHost = configuredUrl.hostname.toLowerCase();
    const isLocalOrigin = ['localhost', '127.0.0.1', '::1'].includes(configuredHost);
    if (renderOrigin && isLocalOrigin) return new URL(renderOrigin).origin;
    return configuredUrl.origin;
  }

  return renderOrigin ? new URL(renderOrigin).origin : 'http://localhost:5000';
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);
}

async function sendEmail({ to, subject, htmlContent }) {
  const apiKey = process.env.BREVO_API_KEY;
  const senderEmail = process.env.BREVO_SENDER_EMAIL;
  const senderName = process.env.BREVO_SENDER_NAME || 'Quadrangle';
  if (!apiKey || !senderEmail) {
    const error = new Error('Email delivery is not configured. Set BREVO_API_KEY and BREVO_SENDER_EMAIL.');
    error.statusCode = 503;
    throw error;
  }

  let response;
  try {
    response = await fetch(BREVO_URL, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'api-key': apiKey,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        sender: { name: senderName, email: senderEmail },
        to: [{ email: to }],
        subject,
        htmlContent,
      }),
      signal: AbortSignal.timeout(10000),
    });
  } catch (cause) {
    const error = new Error('Brevo email delivery failed. Please try again later.');
    error.statusCode = 502;
    error.cause = cause;
    throw error;
  }

  if (!response.ok) {
    const error = new Error(`Brevo email delivery failed (HTTP ${response.status}). Please try again later.`);
    error.statusCode = 502;
    throw error;
  }
}

async function sendVerificationEmail(user, token) {
  const link = new URL('/', getClientOrigin());
  link.searchParams.set('verifyEmail', token);
  const name = escapeHtml(user.name);
  const url = escapeHtml(link.toString());
  await sendEmail({
    to: user.email,
    subject: 'Verify your Quadrangle email address',
    htmlContent: `<p>Hello ${name},</p><p>Please verify your email address to activate your Quadrangle account:</p><p><a href="${url}">Verify your email address</a></p><p>This link expires in 24 hours. If you did not create this account, you can ignore this email.</p>`,
  });
}

async function sendPasswordResetEmail(user, token) {
  const link = new URL('/', getClientOrigin());
  link.searchParams.set('resetPassword', token);
  const name = escapeHtml(user.name);
  const url = escapeHtml(link.toString());
  await sendEmail({
    to: user.email,
    subject: 'Reset your Quadrangle password',
    htmlContent: `<p>Hello ${name},</p><p>Use this link to choose a new Quadrangle password:</p><p><a href="${url}">Reset your password</a></p><p>This link expires in one hour. If you did not request a reset, you can ignore this email.</p>`,
  });
}

module.exports = { sendVerificationEmail, sendPasswordResetEmail };
