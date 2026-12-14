const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const express = require('express');
const createRepairsRouter = require('../routes/repairs');

const quietLogger = { error() {} };

// A fake database that answers by SQL pattern and records the order of events.
function fakeDb(answer) {
  const events = [];
  const conn = {
    async beginTransaction() { events.push('begin'); },
    async query(sql, params) {
      events.push(sql.trim().split(/\s+/).slice(0, 3).join(' '));
      return [await answer(sql, params)];
    },
    async commit() { events.push('commit'); },
    async rollback() { events.push('rollback'); },
    release() { events.push('release'); },
  };
  return { events, async getConnection() { return conn; }, query: conn.query };
}

function fakeNotifier(db, result = { sent: true, to: 'ada@example.com' }) {
  const calls = [];
  return {
    calls,
    enabled: true,
    async send(repairId, message, options) {
      // Remember what had already happened in the database when the email was sent.
      calls.push({ repairId, message, options, eventsSoFar: [...db.events] });
      return result;
    },
  };
}

async function client(t, db, notifier) {
  const app = express();
  app.use(createRepairsRouter(db, { notifier, logger: quietLogger, photoDir: '/nonexistent' }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base,
    async send(method, path, body) {
      const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
      return { status: response.status, body: await response.json() };
    },
  };
}

const newRepair = {
  customer: { name: 'Ada Tester', email: 'ada@example.com', phone: null },
  device: { type: 'Handheld', brand: 'Nintendo', model: 'Game Boy' },
  customer_comments: 'No sound',
};

function createAnswers({ failOn } = {}) {
  return (sql) => {
    if (failOn && failOn.test(sql)) throw Object.assign(new Error('boom'), { code: 'ER_TEST' });
    if (/SELECT customer_id FROM customer/.test(sql)) return [];
    if (/INSERT INTO customer/.test(sql)) return { insertId: 3 };
    if (/INSERT INTO device/.test(sql)) return { insertId: 4 };
    if (/INSERT INTO repair_order/.test(sql)) return { insertId: 5 };
    if (/INSERT INTO edit_history/.test(sql)) return { insertId: 6 };
    throw new Error(`Unexpected query: ${sql}`);
  };
}

test('creating a repair emails the customer after the transaction commits', async t => {
  const db = fakeDb(createAnswers());
  const notifier = fakeNotifier(db);
  const api = await client(t, db, notifier);
  const { status, body } = await api.send('POST', '/repairs', newRepair);
  assert.equal(status, 201);
  assert.equal(body.repair_id, 5);
  assert.match(body.link, new RegExp(`^${api.base}/track/[a-f0-9]{64}$`));
  assert.deepEqual(body.email, { sent: true, to: 'ada@example.com' });
  assert.equal(notifier.calls.length, 1);
  assert.equal(notifier.calls[0].repairId, 5);
  assert.deepEqual(notifier.calls[0].message, { kind: 'created' });
  assert.equal(notifier.calls[0].options.origin, api.base);
  assert.ok(notifier.calls[0].eventsSoFar.includes('commit'), 'email must wait for the commit');
});

test('notify: false creates the repair without emailing', async t => {
  const db = fakeDb(createAnswers());
  const notifier = fakeNotifier(db);
  const api = await client(t, db, notifier);
  const { status, body } = await api.send('POST', '/repairs', { ...newRepair, notify: false });
  assert.equal(status, 201);
  assert.equal(body.email.skipped, true);
  assert.equal(notifier.calls.length, 0);
});

test('a failed save rolls back and sends no email', async t => {
  const db = fakeDb(createAnswers({ failOn: /INSERT INTO device/ }));
  const notifier = fakeNotifier(db);
  const api = await client(t, db, notifier);
  const { status } = await api.send('POST', '/repairs', newRepair);
  assert.equal(status, 500);
  assert.ok(db.events.includes('rollback'));
  assert.ok(!db.events.includes('commit'));
  assert.equal(notifier.calls.length, 0);
});

test('an email failure still returns the saved repair, with the error', async t => {
  const db = fakeDb(createAnswers());
  const notifier = fakeNotifier(db, { sent: false, to: 'ada@example.com', error: 'The email could not be sent' });
  const api = await client(t, db, notifier);
  const { status, body } = await api.send('POST', '/repairs', newRepair);
  assert.equal(status, 201);
  assert.equal(body.repair_id, 5);
  assert.equal(body.email.error, 'The email could not be sent');
});

test('missing required fields are rejected before touching the database', async t => {
  const db = fakeDb(() => { throw new Error('should not query'); });
  const notifier = fakeNotifier(db);
  const api = await client(t, db, notifier);
  const { status } = await api.send('POST', '/repairs', { customer: { name: 'A' }, device: {} });
  assert.equal(status, 400);
  assert.equal(notifier.calls.length, 0);
});

function statusAnswers(current) {
  return sql => {
    if (/SELECT status FROM repair_order/.test(sql)) return current ? [{ status: current }] : [];
    if (/UPDATE repair_order SET status/.test(sql)) return { affectedRows: 1 };
    if (/INSERT INTO edit_history/.test(sql)) return { insertId: 9 };
    throw new Error(`Unexpected query: ${sql}`);
  };
}

test('a status change emails opted-in customers after commit', async t => {
  const db = fakeDb(statusAnswers('In Progress'));
  const notifier = fakeNotifier(db);
  const api = await client(t, db, notifier);
  const { status, body } = await api.send('PATCH', '/repairs/5/status', { status: 'Done' });
  assert.equal(status, 200);
  assert.equal(body.old_status, 'In Progress');
  assert.equal(body.email.sent, true);
  assert.deepEqual(notifier.calls[0].message, { kind: 'status', status: 'Done' });
  assert.equal(notifier.calls[0].options.onlyIfOptedIn, true);
  assert.ok(notifier.calls[0].eventsSoFar.includes('commit'));
});

test('setting the same status again sends nothing', async t => {
  const db = fakeDb(statusAnswers('Done'));
  const notifier = fakeNotifier(db);
  const api = await client(t, db, notifier);
  const { body } = await api.send('PATCH', '/repairs/5/status', { status: 'Done' });
  assert.equal(body.email.skipped, true);
  assert.equal(notifier.calls.length, 0);
});

test('an invalid status or unknown repair sends nothing', async t => {
  const db = fakeDb(statusAnswers(null));
  const notifier = fakeNotifier(db);
  const api = await client(t, db, notifier);
  assert.equal((await api.send('PATCH', '/repairs/5/status', { status: 'Lost' })).status, 400);
  assert.equal((await api.send('PATCH', '/repairs/99/status', { status: 'Done' })).status, 404);
  assert.equal(notifier.calls.length, 0);
});

test('a repair returns its email setting and note visibility as true/false', async t => {
  const db = fakeDb(sql => {
    if (/FROM repair_order r/.test(sql)) return [{ repair_id: 5, notify_customer: 0, status: 'Received' }];
    if (/FROM note/.test(sql)) return [{ note_id: 1, body: 'x', is_public: 1 }];
    return [];
  });
  const api = await client(t, db, fakeNotifier(db));
  const { body } = await api.send('GET', '/repairs/5');
  assert.equal(body.notify_customer, false);
  assert.equal(body.notes[0].is_public, true);
});
