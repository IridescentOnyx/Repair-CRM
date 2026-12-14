const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const express = require('express');
const createNotificationsRouter = require('../routes/notifications');

const quietLogger = { error() {} };

function fakeDb({ repair = true, note = null, affectedRows = 1 } = {}) {
  const queries = [];
  return {
    queries,
    async query(sql, params) {
      queries.push({ sql, params });
      if (/SELECT repair_id FROM repair_order/.test(sql)) return [repair ? [{ repair_id: params[0] }] : []];
      if (/FROM note/.test(sql)) return [note ? [note] : []];
      if (/UPDATE repair_order SET notify_customer/.test(sql)) return [{ affectedRows }];
      throw new Error(`Unexpected query: ${sql}`);
    },
  };
}

function fakeNotifier({ enabled = true, result = { sent: true, to: 'ada@example.com' } } = {}) {
  const calls = [];
  return { enabled, calls, async send(repairId, message, options) { calls.push({ repairId, message, options }); return result; } };
}

async function client(t, db, notifier) {
  const app = express();
  app.use(createNotificationsRouter(db, { notifier, logger: quietLogger }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const base = `http://127.0.0.1:${server.address().port}`;
  return async (method, path, body, raw) => {
    const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json' }, body: raw ?? (body && JSON.stringify(body)) });
    return { status: response.status, body: await response.json() };
  };
}

test('reports whether email is set up', async t => {
  const call = await client(t, fakeDb(), fakeNotifier({ enabled: false }));
  assert.deepEqual((await call('GET', '/notifications/status')).body, { enabled: false });
});

test('resends the tracking link', async t => {
  const notifier = fakeNotifier();
  const call = await client(t, fakeDb(), notifier);
  const { status, body } = await call('POST', '/repairs/7/notify', { type: 'link' });
  assert.equal(status, 200);
  assert.equal(body.email.sent, true);
  assert.equal(notifier.calls[0].repairId, 7);
  assert.deepEqual(notifier.calls[0].message, { kind: 'link' });
});

test('emails a public note', async t => {
  const notifier = fakeNotifier();
  const db = fakeDb({ note: { note_id: 3, body: 'Replaced the speaker', is_public: 1 } });
  const call = await client(t, db, notifier);
  const { status } = await call('POST', '/repairs/7/notify', { type: 'note', note_id: 3 });
  assert.equal(status, 200);
  assert.deepEqual(notifier.calls[0].message, { kind: 'note', note: 'Replaced the speaker' });
  assert.deepEqual(db.queries.at(-1).params, [3, 7], 'the note must belong to this repair');
});

test('never emails an internal note', async t => {
  const notifier = fakeNotifier();
  const call = await client(t, fakeDb({ note: { note_id: 3, body: 'secret', is_public: 0 } }), notifier);
  const { status, body } = await call('POST', '/repairs/7/notify', { type: 'note', note_id: 3 });
  assert.equal(status, 409);
  assert.match(body.error, /Internal notes/);
  assert.equal(notifier.calls.length, 0);
});

test('rejects notes from other repairs, unknown repairs and bad input', async t => {
  const notifier = fakeNotifier();
  const call = await client(t, fakeDb({ note: null }), notifier);
  assert.equal((await call('POST', '/repairs/7/notify', { type: 'note', note_id: 3 })).status, 404);
  assert.equal((await call('POST', '/repairs/7/notify', { type: 'note' })).status, 400);
  assert.equal((await call('POST', '/repairs/7/notify', { type: 'sms' })).status, 400);
  assert.equal((await call('POST', '/repairs/7/notify', { type: 'link', extra: 1 })).status, 400);
  assert.equal((await call('POST', '/repairs/0/notify', { type: 'link' })).status, 400);
  assert.equal((await call('POST', '/repairs/7/notify', null, '{bad json')).status, 400);
  const missing = await client(t, fakeDb({ repair: false }), notifier);
  assert.equal((await missing('POST', '/repairs/99/notify', { type: 'link' })).status, 404);
  assert.equal(notifier.calls.length, 0);
});

test('explains when email is not set up, and when sending fails', async t => {
  const off = await client(t, fakeDb(), fakeNotifier({ enabled: false }));
  assert.equal((await off('POST', '/repairs/7/notify', { type: 'link' })).status, 503);
  const failing = await client(t, fakeDb(), fakeNotifier({ result: { sent: false, error: 'The email could not be sent' } }));
  const { status, body } = await failing('POST', '/repairs/7/notify', { type: 'link' });
  assert.equal(status, 502);
  assert.equal(body.error, 'The email could not be sent');
});

test('turns automatic status emails on and off for one repair', async t => {
  const db = fakeDb();
  const call = await client(t, db, fakeNotifier());
  const { status, body } = await call('PATCH', '/repairs/7/notify', { notify_customer: false });
  assert.equal(status, 200);
  assert.deepEqual(body, { repair_id: 7, notify_customer: false });
  assert.deepEqual(db.queries[0].params, [false, 7]);
  assert.equal((await call('PATCH', '/repairs/7/notify', { notify_customer: 'no' })).status, 400);
  const missing = await client(t, fakeDb({ affectedRows: 0 }), fakeNotifier());
  assert.equal((await missing('PATCH', '/repairs/99/notify', { notify_customer: true })).status, 404);
});
