require('dotenv').config();
const fs = require('fs');
const crypto = require('crypto');
const db = require('./db');
const express = require('express');
const createRepairInformationRouter = require('./routes/repair-information');
const path = require('path');
const createRepairResourcesRouter = require('./routes/repair-resources');
const createAuth = require('./routes/auth');

const app = express();
// Password verification and login checks for technician routes.
const auth = createAuth();
app.use('/auth', auth.router);
app.use(['/repairs', '/notes', '/parts', '/photos'], auth.requireLogin);
app.use(createRepairInformationRouter(db));
app.use(createRepairResourcesRouter(db));
app.use(express.json());
const PORT = process.env.PORT || 4380;

const BOARD_STATUSES =  ['Received', 'Under Review', 'Waiting for Parts', 'In Progress', 'Done', 'Shipped'];
const FRONTEND_DIR = path.join(__dirname, '..', 'frontend');
app.use(express.static(FRONTEND_DIR));

const TRACK_TOKEN = /^[a-f0-9]{64}$/;
const PHOTO_DIR = path.join(__dirname, 'uploads', 'repair-photos');

app.get('/repairs', async (req, res) => {
  try {
    const [rows] = await db.query(`
      SELECT r.repair_id, c.name AS customer, d.type, d.brand, d.model, r.status, r.date_created
      FROM repair_order r
      JOIN customer c ON r.customer_id = c.customer_id
      JOIN device d   ON r.device_id   = d.device_id
    `);
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load repairs' });
  }
});

app.post('/repairs', async (req, res) => {
  const { customer, device, customer_comments } = req.body;

  if (!customer || !customer.name || !customer.email || !device || !device.type) {
    return res.status(400).json({ error: 'Customer name, email, and device type are required' });
  }

    const conn = await db.getConnection();

  try {
    await conn.beginTransaction();

    // 1. Customer: reuse them if this email is already saved, otherwise add them
    const [existing] = await conn.query(
      'SELECT customer_id FROM customer WHERE email = ?',
      [customer.email]
    );

    let customerId;
    if (existing.length > 0) {
      customerId = existing[0].customer_id;
    } else {
      const [newCustomer] = await conn.query(
        `INSERT INTO customer (name, email, phone, ship_address1, ship_address2,
         ship_city, ship_state, ship_zip, ship_country)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [customer.name, customer.email, customer.phone, customer.ship_address1,
         customer.ship_address2, customer.ship_city, customer.ship_state,
         customer.ship_zip, customer.ship_country]
      );
      customerId = newCustomer.insertId;
    }

        // 2. Device
    const [newDevice] = await conn.query(
      `INSERT INTO device (type, brand, model, model_number, serial_number, region, color_edition, accessories_in, \`condition\`)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [device.type, device.brand, device.model, device.model_number, device.serial_number, device.region, device.color_edition, device.accessories_in, device.condition]
    );
    const deviceId = newDevice.insertId;

    // 3. Repair order, with a random code for the customer's link
    const linkToken = crypto.randomBytes(32).toString('hex');
    const [newRepair] = await conn.query(
      `INSERT INTO repair_order (customer_id, device_id, technician_id, customer_comments, link_token)
       VALUES (?, ?, 1, ?, ?)`,
      [customerId, deviceId, customer_comments, linkToken]
    );
    const repairId = newRepair.insertId;

    // 4. Edit history
    await conn.query(
      `INSERT INTO edit_history (repair_id, change_type, details)
       VALUES (?, 'Status', 'Created as Received')`,
      [repairId]
    );

    await conn.commit();
      
    res.status(201).json({
      repair_id: repairId,
      link_token: linkToken,
      link: `${process.env.BASE_URL}/track/${linkToken}`
    });
  
  } catch (err) {
    await conn.rollback();
    console.error(err);
    res.status(500).json({ error: 'Could not create repair' });
  } finally {
    conn.release();
  }
});

app.get('/repairs/:id', async (req, res) => {
  const repairId = req.params.id;

  try {
    const [repairs] = await db.query(
      `SELECT r.repair_id, r.status, r.diagnosis, r.customer_comments, r.shopify_order_id,
              r.link_token, r.date_created, r.expected_done,
              c.customer_id, c.name AS customer_name, c.email, c.phone,
              c.ship_address1, c.ship_address2, c.ship_city, c.ship_state, c.ship_zip, c.ship_country,
              d.device_id, d.type, d.brand, d.model, d.model_number, d.serial_number,
              d.region, d.color_edition, d.accessories_in, d.\`condition\`
       FROM repair_order r
       JOIN customer c ON r.customer_id = c.customer_id
       JOIN device d   ON r.device_id   = d.device_id
       WHERE r.repair_id = ?`,
      [repairId]
    );

    if (repairs.length === 0) {
      return res.status(404).json({ error: 'Repair not found' });
    }
    
    const [notes] = await db.query(
      'SELECT note_id, body, is_public, created_at FROM note WHERE repair_id = ? ORDER BY created_at',
      [repairId]
    );
    const [photos] = await db.query(
      'SELECT photo_id, image_url, date_added FROM repair_photo WHERE repair_id = ? ORDER BY date_added',
      [repairId]
    );
    const [parts] = await db.query(
      'SELECT part_id, part_name, status, quantity FROM part WHERE repair_id = ?',
      [repairId]
    );

    res.json({ ...repairs[0], notes, photos, parts });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load repair' });
  }
});

app.patch('/repairs/:id/status', async (req, res) => {
  const repairId = req.params.id;
  const { status } = req.body;

  if (!BOARD_STATUSES.includes(status)) {
    return res.status(400).json({ error: 'Status must be one of: ' + BOARD_STATUSES.join(', ')});
  }

  const conn = await db.getConnection();

  try {
    await conn.beginTransaction();

    const [rows] = await conn.query(
      'SELECT status FROM repair_order WHERE repair_id = ?',
      [repairId]
    );

    if (rows.length === 0) {
      await conn.rollback();
      return res.status(404).json({ error: 'Repair not found' });
    }

    const oldStatus = rows[0].status;

    await conn.query(
      'UPDATE repair_order SET status = ? WHERE repair_id = ?',
      [status, repairId]
    );

    await conn.query(
      `INSERT INTO edit_history (repair_id, change_type, details)
       VALUES (?, 'Status', ?)`,
      [repairId, `${oldStatus} -> ${status}`]
    );

    await conn.commit();
    res.json({ repair_id: Number(repairId), old_status: oldStatus, status: status });
  } catch (err) {
    await conn.rollback();
    console.error(err);
    res.status(500).json({ error: 'Could not update status' });
  } finally {
    conn.release();
  }
});

app.patch('/repairs/:id', async (req, res) => {
  const repairId = req.params.id;
  const { customer, device, customer_comments } = req.body;

  if (!customer || !customer.name || !customer.email || !device) {
    return res.status(400).json({ error: 'Customer name and email are required' });
  }

  const conn = await db.getConnection();

  try {
    await conn.beginTransaction();

    const [rows] = await conn.query(
      'SELECT customer_id, device_id FROM repair_order WHERE repair_id = ? FOR UPDATE',
      [repairId]
    );

    if (rows.length === 0) {
      await conn.rollback();
      return res.status(404).json({ error: 'Repair not found' });
    }

    const { customer_id, device_id } = rows[0];

    await conn.query(
      'UPDATE customer SET name = ?, email = ?, phone = ? WHERE customer_id = ?',
      [customer.name, customer.email, customer.phone || null, customer_id]
    );
    await conn.query(
      `UPDATE device SET brand = ?, model = ?, model_number = ?, serial_number = ?
       WHERE device_id = ?`,
      [device.brand || null, device.model || null, device.model_number || null,
       device.serial_number || null, device_id]
    );
    await conn.query(
      'UPDATE repair_order SET customer_comments = ? WHERE repair_id = ?',
      [customer_comments || null, repairId]
    );
    await conn.query(
      `INSERT INTO edit_history (repair_id, change_type, details)
       VALUES (?, 'Device', 'Order details edited')`,
      [repairId]
    );

    await conn.commit();
    res.json({ repair_id: Number(repairId) });
  } catch (err) {
    await conn.rollback();
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'Another customer already uses that email' });
    }
    console.error(err);
    res.status(500).json({ error: 'Could not update repair' });
  } finally {
    conn.release();
  }
});

app.delete('/repairs/:id', async (req, res) => {
  const repairId = req.params.id;
  const conn = await db.getConnection();

  try {
    await conn.beginTransaction();

    const [rows] = await conn.query(
      'SELECT device_id FROM repair_order WHERE repair_id = ? FOR UPDATE',
      [repairId]
    );

    if (rows.length === 0) {
      await conn.rollback();
      return res.status(404).json({ error: 'Repair not found' });
    }

    const [photos] = await conn.query(
      'SELECT image_url FROM repair_photo WHERE repair_id = ?',
      [repairId]
    );

    await conn.query('DELETE FROM repair_order WHERE repair_id = ?', [repairId]);
    await conn.query('DELETE FROM device WHERE device_id = ?', [rows[0].device_id]);

    await conn.commit();

    for (const photo of photos) {
      fs.unlink(path.join(PHOTO_DIR, path.basename(photo.image_url)), () => {});
    }

    res.json({ deleted: Number(repairId) });
  } catch (err) {
    await conn.rollback();
    console.error(err);
    res.status(500).json({ error: 'Could not delete repair' });
  } finally {
    conn.release();
  }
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
});
