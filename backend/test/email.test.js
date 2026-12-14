const { test } = require('node:test');
const assert = require('node:assert/strict');
const { renderEmail, STATUS_MESSAGES } = require('../email-templates');
const createMailer = require('../mailer');

const shop = { shopName: 'Retro Byte Meister', shopUrl: 'https://shop.example.com', contactEmail: 'help@example.com' };
const repair = { repair_id: 12, name: 'Ada Lovelace', email: 'ada@example.com', type: 'Handheld', brand: 'Nintendo', model: 'Game Boy Color' };
const link = `https://repairs.example.com/track/${'a'.repeat(64)}`;
const quietLogger = { log() {}, error() {} };

test('every board status has an email that names the device, repair number and link', () => {
  for (const status of ['Received', 'Under Review', 'Waiting for Parts', 'In Progress', 'Done', 'Shipped']) {
    assert.ok(STATUS_MESSAGES[status], `missing template for ${status}`);
    const email = renderEmail({ kind: 'status', status, repair, shop, link });
    assert.match(email.subject, /Nintendo Game Boy Color/);
    assert.match(email.subject, /Repair #12/);
    assert.ok(email.text.includes(link));
    assert.ok(email.html.includes(link));
    assert.match(email.text, /^Hi Ada,/);
    assert.match(email.text, /help@example\.com/);
    assert.equal(email.label, `Status: ${status}`);
  }
});

test('created, link and note emails render their own wording', () => {
  assert.match(renderEmail({ kind: 'created', repair, shop, link }).subject, /We’ve received your Nintendo Game Boy Color/);
  assert.match(renderEmail({ kind: 'link', repair, shop, link }).subject, /Track your/);
  const note = renderEmail({ kind: 'note', note: 'Replaced the speaker.', repair, shop, link });
  assert.match(note.subject, /An update on your/);
  assert.ok(note.text.includes('Replaced the speaker.'));
  assert.ok(note.html.includes('Replaced the speaker.'));
});

test('the "Done" email works for both pickup and return shipping', () => {
  const email = renderEmail({ kind: 'status', status: 'Done', repair, shop, link });
  assert.match(email.text, /pickup or return shipping/);
});

test('customer-supplied text is escaped in HTML and kept on one line in subjects', () => {
  const hostile = { ...repair, name: '<script>alert(1)</script>', brand: 'Sega\r\nBcc: x@evil.test', model: '<b>Genesis</b>' };
  const email = renderEmail({ kind: 'note', note: '<img src=x onerror=alert(1)>', repair: hostile, shop, link });
  assert.ok(!email.html.includes('<script>'));
  assert.ok(!email.html.includes('<img src=x'));
  assert.ok(!email.html.includes('<b>Genesis</b>'));
  assert.ok(email.html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(!/[\r\n]/.test(email.subject));
});

test('unknown kinds and statuses are rejected instead of sending a blank email', () => {
  assert.throws(() => renderEmail({ kind: 'status', status: 'Cancelled', repair, shop, link }));
  assert.throws(() => renderEmail({ kind: 'spam', repair, shop, link }));
});

test('without settings, email is off and sending reports why instead of throwing', async () => {
  const mailer = createMailer({}, { logger: quietLogger });
  assert.equal(mailer.enabled, false);
  assert.deepEqual(await mailer.send({ to: 'a@example.com', subject: 's', text: 't' }), {
    sent: false, to: 'a@example.com', error: 'Email is not set up on the server',
  });
});

test('SMTP needs both a host and a from address', () => {
  assert.equal(createMailer({ SMTP_HOST: 'smtp.example.com' }, { logger: quietLogger }).enabled, false);
  const mailer = createMailer({ SMTP_HOST: 'smtp.example.com', MAIL_FROM: 'Shop <shop@example.com>' }, { logger: quietLogger });
  assert.equal(mailer.enabled, true);
  assert.equal(mailer.mode, 'smtp');
});

test('log mode builds the message and prints it without sending', async () => {
  const printed = [];
  const mailer = createMailer({ MAIL_TRANSPORT: 'log' }, { logger: { log: text => printed.push(text), error() {} } });
  assert.equal(mailer.mode, 'log');
  const result = await mailer.send({ to: 'a@example.com', subject: 'Hello', text: 'Body text', html: '<p>Body</p>' });
  assert.deepEqual(result, { sent: true, to: 'a@example.com' });
  assert.match(printed.join(''), /Subject: Hello[\s\S]*Body text/);
});

test('a transport failure is reported, not thrown', async () => {
  const sent = [];
  const transport = { async sendMail(message) { sent.push(message); throw Object.assign(new Error('auth failed'), { code: 'EAUTH' }); } };
  const mailer = createMailer({ MAIL_FROM: 'shop@example.com', SHOP_EMAIL: 'help@example.com' }, { transport, logger: quietLogger });
  const result = await mailer.send({ to: 'a@example.com', subject: 's', text: 't', html: 'h' });
  assert.deepEqual(result, { sent: false, to: 'a@example.com', error: 'The email could not be sent' });
  assert.equal(sent[0].replyTo, 'help@example.com');
  assert.equal(sent[0].from, 'shop@example.com');
});
