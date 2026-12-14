const { test } = require('node:test');
const assert = require('node:assert/strict');
const createNotifier = require('../notifier');

const token = 'b'.repeat(64);
const settings = { shopName: 'Retro Byte Meister', shopUrl: null, contactEmail: null, baseUrl: 'https://repairs.example.com' };
const quietLogger = { error() {} };

function setup({ contact = { repair_id: 7, link_token: token, notify_customer: 1, name: 'Ada', email: 'ada@example.com', type: 'Handheld', brand: 'Nintendo', model: 'Game Boy' }, mailResult = { sent: true, to: 'ada@example.com' }, enabled = true, historyError = null } = {}) {
  const queries = [];
  const mails = [];
  const db = {
    async query(sql, params) {
      queries.push({ sql, params });
      if (/^\s*SELECT/.test(sql)) return [contact ? [contact] : []];
      if (/INSERT INTO edit_history/.test(sql)) {
        if (historyError) throw historyError;
        return [{ insertId: 1 }];
      }
      throw new Error(`Unexpected query ${sql}`);
    },
  };
  const mailer = { enabled, async send(message) { mails.push(message); return { ...mailResult, to: message.to }; } };
  return { notifier: createNotifier(db, mailer, settings, quietLogger), queries, mails };
}

test('sends the email with the tracking link and records it in history', async () => {
  const { notifier, queries, mails } = setup();
  const result = await notifier.send(7, { kind: 'status', status: 'Done' });
  assert.equal(result.sent, true);
  assert.equal(mails.length, 1);
  assert.equal(mails[0].to, 'ada@example.com');
  assert.ok(mails[0].text.includes(`https://repairs.example.com/track/${token}`));
  const history = queries.find(query => /INSERT INTO edit_history/.test(query.sql));
  assert.deepEqual(history.params, [7, 'Email', 'Status: Done email sent to ada@example.com']);
});

test('uses the request origin when BASE_URL is not set', async () => {
  const queries = [];
  const db = { async query(sql, params) { queries.push(sql); return /SELECT/.test(sql) ? [[{ repair_id: 7, link_token: token, notify_customer: 1, name: 'A', email: 'a@example.com', type: 'Other' }]] : [{}]; } };
  const mails = [];
  const notifier = createNotifier(db, { enabled: true, async send(m) { mails.push(m); return { sent: true, to: m.to }; } }, { ...settings, baseUrl: null }, quietLogger);
  await notifier.send(7, { kind: 'link' }, { origin: 'http://localhost:4380' });
  assert.ok(mails[0].text.includes(`http://localhost:4380/track/${token}`));
});

test('customers who opted out of status emails are skipped', async () => {
  const { notifier, mails, queries } = setup({ contact: { repair_id: 7, link_token: token, notify_customer: 0, name: 'Ada', email: 'ada@example.com', type: 'Other' } });
  const result = await notifier.send(7, { kind: 'status', status: 'Done' }, { onlyIfOptedIn: true });
  assert.equal(result.sent, false);
  assert.equal(result.skipped, true);
  assert.equal(mails.length, 0);
  assert.ok(!queries.some(query => /INSERT/.test(query.sql)));
});

test('nothing is queried or sent when email is turned off', async () => {
  const { notifier, mails, queries } = setup({ enabled: false });
  const result = await notifier.send(7, { kind: 'created' });
  assert.equal(result.skipped, true);
  assert.equal(mails.length + queries.length, 0);
});

test('a failed send is reported and recorded as failed', async () => {
  const { notifier, queries } = setup({ mailResult: { sent: false, error: 'The email could not be sent' } });
  const result = await notifier.send(7, { kind: 'created' });
  assert.equal(result.sent, false);
  assert.equal(result.error, 'The email could not be sent');
  assert.equal(queries.at(-1).params[2], 'Repair received email failed for ada@example.com');
});

test('a history write failure does not hide a successful send', async () => {
  const { notifier } = setup({ historyError: new Error('db down') });
  const result = await notifier.send(7, { kind: 'created' });
  assert.equal(result.sent, true);
});

test('a missing repair or a database error returns a result instead of throwing', async () => {
  assert.equal((await setup({ contact: null }).notifier.send(99, { kind: 'link' })).error, 'Repair not found');
  const broken = createNotifier({ async query() { throw new Error('db down'); } }, { enabled: true, async send() { throw new Error('should not send'); } }, settings, quietLogger);
  assert.equal((await broken.send(7, { kind: 'link' })).sent, false);
});
