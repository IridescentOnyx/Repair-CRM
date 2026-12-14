// Customer email controls for the technician: check setup, resend the link,
// email a public note, and turn automatic status emails on or off for a repair.
const express = require('express');

function parseId(value) {
  const id = Number(value);
  if (!/^[1-9]\d*$/.test(String(value)) || !Number.isSafeInteger(id) || id > 2147483647) return null;
  return id;
}

module.exports = function createNotificationsRouter(db, options = {}) {
  const router = express.Router();
  const logger = options.logger || console;
  const notifier = options.notifier;
  const baseUrl = options.baseUrl || null;
  const origin = req => baseUrl || `${req.protocol}://${req.get('host')}`;

  router.use(['/repairs/:id/notify'], express.json({ limit: '2kb' }));

  router.get('/notifications/status', (req, res) => {
    res.json({ enabled: notifier.enabled });
  });

  router.post('/repairs/:id/notify', async (req, res) => {
    const repairId = parseId(req.params.id);
    if (!repairId) return res.status(400).json({ error: 'ID must be a positive integer within the MySQL INT range' });
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !['type', 'note_id'].includes(key))) {
      return res.status(400).json({ error: 'Send { "type": "link" } or { "type": "note", "note_id": 1 }' });
    }
    if (!['link', 'note'].includes(body.type)) return res.status(400).json({ error: 'type must be "link" or "note"' });
    if (!notifier.enabled) return res.status(503).json({ error: 'Email is not set up on the server' });

    let message = { kind: 'link' };
    try {
      const [repairs] = await db.query('SELECT repair_id FROM repair_order WHERE repair_id = ?', [repairId]);
      if (!repairs.length) return res.status(404).json({ error: 'Repair not found' });

      if (body.type === 'note') {
        const noteId = parseId(body.note_id);
        if (!noteId) return res.status(400).json({ error: 'note_id must be a positive integer' });
        const [notes] = await db.query('SELECT note_id, body, is_public FROM note WHERE note_id = ? AND repair_id = ?', [noteId, repairId]);
        if (!notes.length) return res.status(404).json({ error: 'Note not found on this repair' });
        // Internal notes must never reach the customer.
        if (!notes[0].is_public) return res.status(409).json({ error: 'Internal notes cannot be emailed. Mark the note "Visible to customer" first.' });
        message = { kind: 'note', note: notes[0].body };
      }
    } catch (error) {
      logger.error('Could not prepare email', { code: error.code || 'DATABASE_ERROR' });
      return res.status(500).json({ error: 'Could not send email' });
    }

    const email = await notifier.send(repairId, message, { origin: origin(req) });
    if (!email.sent) return res.status(502).json({ error: email.error || 'The email could not be sent', email });
    res.json({ email });
  });

  router.patch('/repairs/:id/notify', async (req, res) => {
    const repairId = parseId(req.params.id);
    if (!repairId) return res.status(400).json({ error: 'ID must be a positive integer within the MySQL INT range' });
    const body = req.body;
    if (!body || typeof body !== 'object' || Object.keys(body).length !== 1 || typeof body.notify_customer !== 'boolean') {
      return res.status(400).json({ error: 'Send { "notify_customer": true } or false' });
    }
    try {
      const [result] = await db.query('UPDATE repair_order SET notify_customer = ? WHERE repair_id = ?', [body.notify_customer, repairId]);
      if (!result.affectedRows) return res.status(404).json({ error: 'Repair not found' });
      res.json({ repair_id: repairId, notify_customer: body.notify_customer });
    } catch (error) {
      logger.error('Could not update email setting', { code: error.code || 'DATABASE_ERROR' });
      res.status(500).json({ error: 'Could not update email setting' });
    }
  });

  router.use((error, req, res, next) => {
    if (error.type === 'entity.parse.failed' || error.type === 'entity.too.large') {
      return res.status(error.status).json({ error: error.type === 'entity.too.large' ? 'Request is too large' : 'Invalid JSON' });
    }
    next(error);
  });

  return router;
};
