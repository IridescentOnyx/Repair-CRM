// Server features the technician app adapts to. Filled in after sign-in.
import { api } from './api.js';

export const config = { emailEnabled: false };

export async function loadConfig() {
  try {
    const status = await api.get('/notifications/status');
    config.emailEnabled = Boolean(status.enabled);
  } catch {
    config.emailEnabled = false;
  }
  document.body.classList.toggle('email-off', !config.emailEnabled);
}

// One line for a toast describing what happened to an email.
export function emailSummary(email) {
  if (!email || email.skipped) return '';
  return email.sent ? `Emailed ${email.to}` : '';
}
