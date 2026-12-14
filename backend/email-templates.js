// Customer email wording. Edit the text here to change what customers receive.
// Every message works for both drop-off and mail-in repairs.

const STATUS_MESSAGES = {
  'Received': {
    subject: 'We have your {device}',
    lead: 'Your {device} is checked in and in line for a technician.',
  },
  'Under Review': {
    subject: 'We’re taking a look at your {device}',
    lead: 'A technician is diagnosing your {device} to find out exactly what it needs.',
  },
  'Waiting for Parts': {
    subject: 'Waiting on parts for your {device}',
    lead: 'We’ve ordered the parts your {device} needs. We’ll continue as soon as they arrive.',
  },
  'In Progress': {
    subject: 'Your {device} repair is underway',
    lead: 'Work on your {device} has started.',
  },
  'Done': {
    subject: 'Your {device} is repaired',
    lead: 'Good news: the repair on your {device} is complete. We’ll be in touch about pickup or return shipping.',
  },
  'Shipped': {
    subject: 'Your {device} is on its way back',
    lead: 'Your {device} has shipped back to you. Thanks for trusting us with it!',
  },
};

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]
  ));
}

// Keep subjects on one line, whatever the customer typed.
function oneLine(value) {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
}

function deviceName(repair) {
  return oneLine([repair.brand, repair.model].filter(Boolean).join(' ') || repair.type || 'device');
}

function firstName(name) {
  return oneLine(name).split(/\s+/)[0] || 'there';
}

// kind: 'created' | 'status' | 'link' | 'note'
function renderEmail({ kind, status, note, repair, shop, link }) {
  const device = deviceName(repair);
  const fill = text => text.replaceAll('{device}', device);
  const order = `Repair #${repair.repair_id}`;
  let subject;
  let lead;
  let label;

  if (kind === 'created') {
    subject = `We’ve received your ${device} (${order})`;
    lead = `Thanks for choosing ${shop.shopName}! Your ${device} is checked in. You can follow every step of the repair at the link below.`;
    label = 'Repair received';
  } else if (kind === 'status') {
    const message = STATUS_MESSAGES[status];
    if (!message) throw new Error(`No email template for status ${status}`);
    subject = `${fill(message.subject)} (${order})`;
    lead = fill(message.lead);
    label = `Status: ${status}`;
  } else if (kind === 'link') {
    subject = `Track your ${device} repair (${order})`;
    lead = `Here’s your private link to follow the repair on your ${device}.`;
    label = 'Tracking link';
  } else if (kind === 'note') {
    subject = `An update on your ${device} (${order})`;
    lead = `There’s an update on your ${device}:`;
    label = 'Update';
  } else {
    throw new Error(`Unknown email kind ${kind}`);
  }

  const greeting = `Hi ${firstName(repair.name)},`;
  const contact = shop.contactEmail ? `Questions? Just reply to this email or write to ${shop.contactEmail}.` : 'Questions? Just reply to this email.';
  const noteText = kind === 'note' ? String(note ?? '').trim() : '';

  const text = [
    greeting,
    '',
    lead,
    ...(noteText ? ['', noteText] : []),
    '',
    `Track your repair: ${link}`,
    '',
    contact,
    '',
    `— ${shop.shopName}`,
    ...(shop.shopUrl ? [shop.shopUrl] : []),
  ].join('\n');

  const paragraph = content => `<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#344054">${content}</p>`;
  const html = `<!doctype html>
<html><body style="margin:0;padding:0;background:#f6f7f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f7f9;padding:32px 16px">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e4e7ec;border-radius:12px">
<tr><td style="padding:24px 32px;border-bottom:1px solid #e4e7ec;font-size:16px;font-weight:600;color:#101828">${escapeHtml(shop.shopName)}</td></tr>
<tr><td style="padding:32px">
<p style="margin:0 0 4px;font-size:13px;color:#667085">${escapeHtml(order)} · ${escapeHtml(device)}</p>
<h1 style="margin:0 0 20px;font-size:20px;line-height:1.3;color:#101828">${escapeHtml(subject.replace(` (${order})`, ''))}</h1>
${paragraph(escapeHtml(greeting))}
${paragraph(escapeHtml(lead))}
${noteText ? `<div style="margin:0 0 20px;padding:14px 16px;background:#f9fafb;border:1px solid #e4e7ec;border-radius:8px;font-size:15px;line-height:1.6;color:#101828;white-space:pre-wrap">${escapeHtml(noteText)}</div>` : ''}
<p style="margin:24px 0"><a href="${escapeHtml(link)}" style="display:inline-block;padding:12px 20px;background:#2563eb;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600;font-size:15px">Track your repair</a></p>
${paragraph(escapeHtml(contact))}
</td></tr>
<tr><td style="padding:20px 32px;border-top:1px solid #e4e7ec;font-size:12px;color:#98a2b3">You’re receiving this because ${escapeHtml(shop.shopName)} is repairing your device.${shop.shopUrl ? ` <a href="${escapeHtml(shop.shopUrl)}" style="color:#667085">${escapeHtml(shop.shopUrl.replace(/^https?:\/\//, ''))}</a>` : ''}</td></tr>
</table>
</td></tr>
</table>
</body></html>`;

  return { subject: oneLine(subject), text, html, label };
}

module.exports = { renderEmail, escapeHtml, STATUS_MESSAGES };
