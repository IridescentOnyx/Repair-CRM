require('dotenv').config();
const db = require('./db');
const express = require('express');
const path = require('path');
const createAuth = require('./routes/auth');
const createRepairsRouter = require('./routes/repairs');
const createRepairInformationRouter = require('./routes/repair-information');
const createRepairResourcesRouter = require('./routes/repair-resources');
const createNotificationsRouter = require('./routes/notifications');
const createMailer = require('./mailer');
const createNotifier = require('./notifier');
const { shopSettings } = require('./settings');

const app = express();
const PORT = process.env.PORT || 4380;
const settings = shopSettings();
const mailer = createMailer();
const notifier = createNotifier(db, mailer, settings);

const FRONTEND_DIR = path.join(__dirname, '..', 'frontend');
const TRACK_TOKEN = /^[a-f0-9]{64}$/;
const PHOTO_DIR = path.join(__dirname, 'uploads', 'repair-photos');

// Password verification and login checks for technician routes.
const auth = createAuth();
app.use('/auth', auth.router);
app.use(['/repairs', '/notes', '/parts', '/photos', '/notifications'], auth.requireLogin);
app.use(createNotificationsRouter(db, { notifier, baseUrl: settings.baseUrl }));
app.use(createRepairInformationRouter(db));
app.use(createRepairResourcesRouter(db));
app.use(createRepairsRouter(db, { notifier, baseUrl: settings.baseUrl, photoDir: PHOTO_DIR }));
app.use(express.static(FRONTEND_DIR));

// Public shop details for the customer page (footer links, contact email).
app.get('/site.json', (req, res) => {
  res.json({ shopName: settings.shopName, shopUrl: settings.shopUrl, contactEmail: settings.contactEmail });
});

// The customer's page. Its CSS and JS load from absolute paths, so only the page itself is served here.
app.get('/track/:token', (req, res) => {
  if (!TRACK_TOKEN.test(req.params.token)) {
    return res.status(404).send('Repair not found');
  }
  res.set('Cache-Control', 'no-store');
  res.set('Referrer-Policy', 'no-referrer');
  res.sendFile('track.html', { root: FRONTEND_DIR });
});

app.get('/track/:token/data', async (req, res) => {
  const token = req.params.token;

  if (!TRACK_TOKEN.test(token)) {
    return res.status(404).json({ error: 'Repair not found' });
  }

  try {
    const [repairs] = await db.query(
      `SELECT r.repair_id, r.status, r.date_created, r.expected_done,
              d.type, d.brand, d.model
       FROM repair_order r
       JOIN device d ON r.device_id = d.device_id
       WHERE r.link_token = ?`,
      [token]
    );

    if (repairs.length === 0) {
      return res.status(404).json({ error: 'Repair not found' });
    }

    const repair = repairs[0];

    const [notes] = await db.query(
      'SELECT body, created_at FROM note WHERE repair_id = ? AND is_public = TRUE ORDER BY created_at',
      [repair.repair_id]
    );
    const [parts] = await db.query(
      'SELECT part_name, status FROM part WHERE repair_id = ?',
      [repair.repair_id]
    );
    const [photos] = await db.query(
      'SELECT photo_id, date_added FROM repair_photo WHERE repair_id = ? ORDER BY date_added',
      [repair.repair_id]
    );
    const [updates] = await db.query(
      'SELECT MAX(changed_at) AS last_updated FROM edit_history WHERE repair_id = ?',
      [repair.repair_id]
    );

    res.set('Cache-Control', 'no-store');
    res.json({
      order_number: repair.repair_id,
      status: repair.status,
      device: { type: repair.type, brand: repair.brand, model: repair.model },
      date_created: repair.date_created,
      expected_done: repair.expected_done,
      last_updated: updates[0].last_updated,
      notes,
      parts,
      photos: photos.map(photo => ({
        url: `/track/${token}/photos/${photo.photo_id}`,
        date_added: photo.date_added
      }))
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load repair' });
  }
});

app.get('/track/:token/photos/:photoId', async (req, res) => {
  const { token, photoId } = req.params;

  if (!TRACK_TOKEN.test(token) || !/^[1-9]\d*$/.test(photoId)) {
    return res.status(404).json({ error: 'Photo not found' });
  }

  try {
    const [rows] = await db.query(
      `SELECT p.image_url
       FROM repair_photo p
       JOIN repair_order r ON p.repair_id = r.repair_id
       WHERE r.link_token = ? AND p.photo_id = ?`,
      [token, photoId]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'Photo not found' });
    }

    const filename = path.basename(rows[0].image_url);
    res.sendFile(filename, {
      root: PHOTO_DIR,
      headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }
    }, (err) => {
      if (err && !res.headersSent) {
        res.status(404).json({ error: 'Photo not found' });
      }
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load photo' });
  }
});

app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
  console.log(mailer.enabled
    ? `Customer emails: on (${mailer.mode === 'log' ? 'printed here, not sent' : 'sending via SMTP'})`
    : 'Customer emails: off (see "Email setup" in README.md)');
});
