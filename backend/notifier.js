// Emails a repair's customer and records the attempt in the repair's history.
// Always runs after the database change has committed, and never throws.
const { renderEmail } = require('./email-templates');

module.exports = function createNotifier(db, mailer, settings, logger = console) {
  async function contact(repairId) {
    const [rows] = await db.query(
      `SELECT r.repair_id, r.link_token, r.notify_customer, c.name, c.email, d.type, d.brand, d.model
       FROM repair_order r
       JOIN customer c ON r.customer_id = c.customer_id
       JOIN device d   ON r.device_id   = d.device_id
       WHERE r.repair_id = ?`,
      [repairId]
    );
    return rows[0] || null;
  }

  // message: { kind, status?, note? }. options: { origin, onlyIfOptedIn }
  async function send(repairId, message, options = {}) {
    if (!mailer.enabled) return { sent: false, skipped: true, error: 'Email is not set up on the server' };
    let repair;
    try {
      repair = await contact(repairId);
    } catch (error) {
      logger.error('Could not load repair for email', { code: error.code || 'DATABASE_ERROR' });
      return { sent: false, error: 'The email could not be sent' };
    }
    if (!repair) return { sent: false, error: 'Repair not found' };
    if (options.onlyIfOptedIn && !repair.notify_customer) return { sent: false, skipped: true, to: repair.email };

    const base = settings.baseUrl || options.origin;
    const link = `${base}/track/${repair.link_token}`;
    let email;
    try {
      email = renderEmail({ ...message, repair, shop: settings, link });
    } catch (error) {
      logger.error('Could not build email', { message: error.message });
      return { sent: false, to: repair.email, error: 'The email could not be built' };
    }

    const result = await mailer.send({ to: repair.email, subject: email.subject, text: email.text, html: email.html });
    // Record every attempt so the technician can see what the customer was sent.
    const details = `${email.label} email ${result.sent ? 'sent to' : 'failed for'} ${repair.email}`.slice(0, 255);
    try {
      await db.query('INSERT INTO edit_history (repair_id, change_type, details) VALUES (?, ?, ?)', [repairId, 'Email', details]);
    } catch (error) {
      logger.error('Could not record email in history', { code: error.code || 'DATABASE_ERROR' });
    }
    return { ...result, label: email.label };
  }

  return { get enabled() { return mailer.enabled; }, send };
};
