// Technician app entry point: sign in, then wire the board, panel and new-repair dialog together.
import { api, setUnauthorizedHandler } from './api.js';
import { exclusive } from './lock.js';
import { initBoard, setRepairs, setActive, getRepair } from './board.js';
import { initPanel, openRepair, closePanel, refreshIfOpen } from './panel.js';
import { initNewRepair } from './new-repair.js';
import { hydrateIcons, toast } from './ui.js';
import { loadConfig, emailSummary } from './config.js';

const loginScreen = document.getElementById('login-screen');
const loginForm = document.getElementById('login-form');
const loginError = document.getElementById('login-error');
const password = document.getElementById('login-password');
const app = document.getElementById('app');

hydrateIcons();

async function loadRepairs() {
  try {
    setRepairs(await api.get('/repairs'));
  } catch (error) {
    toast(`Could not load repairs. ${error.message}`, 'error');
  }
}

function open(id) {
  setActive(id);
  openRepair(id);
}

// Save a new status, then move the card and refresh the open panel.
async function moveRepair(id, status) {
  const repair = getRepair(id);
  if (!repair) return;
  const result = await exclusive(async () => {
    try {
      return await api.patch(`/repairs/${id}/status`, { status });
    } catch (error) {
      toast(`Could not move repair #${id}. ${error.message}`, 'error');
      return null;
    }
  });
  if (result === undefined) return toast('Wait for the current save to finish.', 'info');
  if (!result) return;
  const emailed = emailSummary(result.email);
  toast(`#${id} moved to ${status}${emailed ? ` · ${emailed}` : ''}`, 'success');
  if (result.email && !result.email.sent && !result.email.skipped) {
    toast(`Status saved, but the email to ${result.email.to || 'the customer'} didn't send: ${result.email.error}`, 'error');
  }
  await loadRepairs();
  await refreshIfOpen(id);
}

function showApp() {
  loginScreen.hidden = true;
  app.hidden = false;
}

function showLogin() {
  closePanel();
  document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
  app.hidden = true;
  loginScreen.hidden = false;
  password.focus();
}

initBoard({ onOpen: open, onMove: moveRepair });
initPanel({ onMove: moveRepair, onChanged: loadRepairs, onClosed: () => setActive(null) });
initNewRepair({ onCreated: async id => { await loadRepairs(); open(id); } });
setUnauthorizedHandler(showLogin);

// The login screen only closes once the server accepts the password.
let signingIn = false;
loginForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (signingIn || !password.value) return;
  signingIn = true;
  loginError.hidden = true;
  const button = loginForm.querySelector('button');
  button.disabled = true;
  try {
    await api.post('/auth/login', { password: password.value });
    password.value = '';
    await loadConfig();
    showApp();
    await loadRepairs();
  } catch (error) {
    password.value = '';
    loginError.textContent = error.message;
    loginError.hidden = false;
    password.focus();
  } finally {
    signingIn = false;
    button.disabled = false;
  }
});

document.getElementById('sign-out').addEventListener('click', async () => {
  try {
    await api.post('/auth/logout');
  } catch (error) {
    return toast(error.message, 'error');
  }
  setRepairs([]);
  showLogin();
});

// Reuse an existing session on refresh; otherwise wait for the password.
api.get('/auth/session').then(async session => {
  if (session.authenticated && !signingIn) {
    await loadConfig();
    showApp();
    await loadRepairs();
  } else {
    password.focus();
  }
}).catch(error => toast(error.message, 'error'));
