// Sends email through SMTP (Gmail, Resend, Postmark, SES, ...) using settings from .env.
// Without settings, email is simply turned off and the rest of the app keeps working.
const nodemailer = require('nodemailer');

function createMailer(env = process.env, options = {}) {
  const logger = options.logger || console;
  const shopName = (env.SHOP_NAME || 'Retro Byte Meister').trim();
  const replyTo = (env.SHOP_EMAIL || '').trim() || undefined;
  let from = (env.MAIL_FROM || '').trim();
  let transport = options.transport || null;
  let mode = transport ? 'custom' : 'off';

  if (!transport && env.MAIL_TRANSPORT === 'log') {
    // Builds the full message but prints it instead of sending it. For local testing.
    transport = nodemailer.createTransport({ jsonTransport: true });
    mode = 'log';
    from = from || `"${shopName}" <no-reply@example.com>`;
  } else if (!transport && env.SMTP_HOST && from) {
    const port = Number(env.SMTP_PORT) || 587;
    transport = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port,
      secure: port === 465,
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
    });
    mode = 'smtp';
  }

  const enabled = Boolean(transport);

  // Never throws: returns { sent, to, error? } so callers can report the result.
  async function send({ to, subject, text, html }) {
    if (!enabled) return { sent: false, to, error: 'Email is not set up on the server' };
    try {
      await transport.sendMail({ from: from || undefined, replyTo, to, subject, text, html });
      if (mode === 'log') logger.log(`\n[email] To: ${to}\n[email] Subject: ${subject}\n${text}\n`);
      return { sent: true, to };
    } catch (error) {
      logger.error('Could not send email', { code: error.code || 'EMAIL_ERROR', response: error.responseCode });
      return { sent: false, to, error: 'The email could not be sent' };
    }
  }

  return { enabled, mode, send };
}

module.exports = createMailer;
