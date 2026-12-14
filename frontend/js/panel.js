// The side panel: everything about one repair, split into tabs.
import { api } from './api.js';
import { exclusive, isBusy, onBusyChange } from './lock.js';
import {
  STATUSES, PART_STATUSES, el, icon, badge, toast, confirmDialog, copyText,
  formatDate, formatDay, formatDateTime,
} from './ui.js';
import { config } from './config.js';

const panel = document.getElementById('panel');
const viewer = document.getElementById('photo-viewer');
const PHOTO_URL = /^\/photos\/files\/[a-f0-9]{48}\.webp$/;
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const TABS = ['Overview', 'Work', 'Parts', 'Photos', 'History'];

const state = { repair: null, history: [], tab: 'Overview', editing: false, version: 0 };
let hooks = { onMove() {}, onChanged() {}, onClosed() {} };

let header;
let body;

export function initPanel(callbacks) {
  hooks = callbacks;
  onBusyChange(busy => {
    panel.classList.toggle('is-busy', busy);
    if (busy) panel.setAttribute('aria-busy', 'true');
    else panel.removeAttribute('aria-busy');
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !panel.hidden && !document.querySelector('dialog[open]')) closePanel();
  });
  viewer.querySelector('[data-close]').addEventListener('click', () => viewer.close());
  viewer.addEventListener('click', event => { if (event.target === viewer) viewer.close(); });
}

export function currentRepairId() {
  return state.repair?.repair_id ?? null;
}

// Load a repair into the panel. Calling it again for the open repair refreshes it in place.
export async function openRepair(id) {
  if (isBusy()) return;
  const version = ++state.version;
  const refreshing = state.repair?.repair_id === id;
  if (!refreshing) {
    state.repair = null;
    state.tab = 'Overview';
    state.editing = false;
    panel.hidden = false;
    panel.replaceChildren(el('div', { class: 'panel-loading' }, 'Loading repair…'));
  }
  try {
    const [repair, history] = await Promise.all([api.get(`/repairs/${id}`), api.get(`/repairs/${id}/history`)]);
    // A newer request (another repair was clicked) wins.
    if (version !== state.version) return;
    state.repair = repair;
    state.history = history;
    render();
  } catch (error) {
    if (version !== state.version) return;
    toast(error.message, 'error');
    if (!refreshing) closePanel();
  }
}

export function closePanel() {
  if (isBusy()) return;
  state.version++;
  state.repair = null;
  state.editing = false;
  panel.hidden = true;
  panel.replaceChildren();
  hooks.onClosed();
}

// Save one change, then refresh the history. Only one save runs at a time.
async function save(change, { success = 'Saved', after } = {}) {
  if (!state.repair) return false;
  const repair = state.repair;
  const result = await exclusive(async () => {
    let saved = false;
    let value;
    try {
      value = await change(repair);
      saved = true;
      if (after) await after(repair);
      const history = await api.get(`/repairs/${repair.repair_id}/history`);
      if (state.repair === repair) {
        state.history = history;
        renderTabs();
        if (state.tab === 'History') renderBody();
      }
      toast(typeof success === 'function' ? success(value) : success, 'success');
    } catch (error) {
      toast(saved ? `Saved, but the details couldn't refresh. Reopen the repair. (${error.message})` : error.message, 'error');
    }
    return saved;
  });
  return Boolean(result);
}

// ---------- Rendering ----------
function deviceName(repair) {
  return [repair.brand, repair.model].filter(Boolean).join(' ') || repair.type;
}

function render() {
  header = el('div', { class: 'panel-header' });
  body = el('div', { class: 'panel-body', role: 'tabpanel' });
  panel.replaceChildren(header, body);
  renderHeader();
  renderBody();
}

function renderHeader() {
  const repair = state.repair;
  header.replaceChildren(
    el('div', { class: 'panel-title-row' },
      el('div', {},
        el('p', { class: 'panel-eyebrow' }, `Repair #${repair.repair_id}`),
        el('h2', { class: 'panel-title' }, deviceName(repair)),
      ),
      el('button', { type: 'button', class: 'btn btn-ghost btn-icon', 'aria-label': 'Close panel', onclick: closePanel }, icon('x')),
    ),
    el('div', { class: 'panel-meta' }, badge(repair.status), el('span', {}, `${repair.customer_name} · ${formatDate(repair.date_created)}`)),
    el('div', { class: 'tabs', role: 'tablist' }),
  );
  renderTabs();
}

function renderTabs() {
  const repair = state.repair;
  const counts = { Work: repair.notes.length, Parts: repair.parts.length, Photos: repair.photos.length, History: state.history.length };
  const tabs = TABS.map(name => el('button', {
    type: 'button',
    class: 'tab',
    role: 'tab',
    'aria-selected': String(state.tab === name),
    onclick: () => { state.tab = name; renderTabs(); renderBody(); },
  }, name, counts[name] ? el('span', { class: 'tab-count' }, counts[name]) : null));
  header.querySelector('.tabs').replaceChildren(...tabs);
}

function renderBody() {
  const views = { Overview: overviewTab, Work: workTab, Parts: partsTab, Photos: photosTab, History: historyTab };
  body.replaceChildren(...[views[state.tab]()].flat());
  body.scrollTop = 0;
}

function section(title, action, ...content) {
  return el('section', { class: 'section' },
    el('div', { class: 'section-header' }, el('h3', { class: 'section-title' }, title), action),
    ...content,
  );
}

function details(rows) {
  return el('dl', { class: 'details' }, rows.flatMap(([label, value]) => [el('dt', {}, label), el('dd', {}, value || '')]));
}

// ---------- Overview ----------
function overviewTab() {
  const repair = state.repair;

  const status = el('select', { class: 'select', 'aria-label': 'Status' },
    STATUSES.map(value => el('option', { value, selected: value === repair.status }, value)));
  status.addEventListener('change', () => {
    const next = status.value;
    status.value = repair.status; // Only show the new status once it has saved.
    hooks.onMove(repair.repair_id, next);
  });

  const link = `${location.origin}/track/${repair.link_token}`;
  const linkInput = el('input', { class: 'input', readOnly: true, value: link, 'aria-label': 'Customer tracking link' });

  return [
    section('Status', null, status),
    state.editing ? editForm(repair) : section('Customer & device',
      el('button', { type: 'button', class: 'btn btn-sm', onclick: () => { state.editing = true; renderBody(); } }, icon('edit'), 'Edit'),
      details([
        ['Name', repair.customer_name],
        ['Email', repair.email ? el('a', { href: `mailto:${repair.email}` }, repair.email) : ''],
        ['Phone', repair.phone],
      ]),
      details([
        ['Device type', repair.type],
        ['Brand', repair.brand],
        ['Model', repair.model],
        ['Model number', repair.model_number],
        ['Serial number', repair.serial_number],
        ...[['Region', repair.region], ['Color / edition', repair.color_edition], ['Came with', repair.accessories_in], ['Condition', repair.condition]]
          .filter(([, value]) => value),
        ['Problem', repair.customer_comments],
      ]),
    ),
    section('Customer tracking link', null,
      el('p', { class: 'muted' }, 'Send this private link to the customer so they can follow the repair.'),
      el('div', { class: 'link-box' },
        linkInput,
        el('button', {
          type: 'button', class: 'btn btn-icon', title: 'Copy link', 'aria-label': 'Copy link',
          onclick: async () => toast(await copyText(link, linkInput) ? 'Link copied' : 'Select the link and copy it', 'success'),
        }, icon('copy')),
        el('a', { class: 'btn btn-icon', href: link, target: '_blank', rel: 'noopener', title: 'Open tracking page', 'aria-label': 'Open tracking page' }, icon('external')),
      ),
    ),
    emailSection(repair),
    section('Dates', null, details([
      ['Received', formatDateTime(repair.date_created)],
      ['Expected done', formatDay(repair.expected_done)],
      ...(repair.shopify_order_id ? [['Shopify order', repair.shopify_order_id]] : []),
    ])),
    section('Delete repair', null,
      el('div', { class: 'danger-zone' },
        el('p', {}, 'Removes the repair with its notes, parts, photos and history.'),
        el('button', { type: 'button', class: 'btn btn-danger btn-sm', onclick: deleteRepair }, 'Delete'),
      ),
    ),
  ];
}

// Automatic status emails and a way to resend the tracking link.
function emailSection(repair) {
  const enabled = config.emailEnabled;
  const toggle = el('input', { type: 'checkbox', checked: repair.notify_customer, disabled: !enabled });
  toggle.addEventListener('change', async () => {
    const next = toggle.checked;
    const saved = await save(async current => {
      await api.patch(`/repairs/${current.repair_id}/notify`, { notify_customer: next });
      current.notify_customer = next;
    }, { success: next ? 'Status emails turned on' : 'Status emails turned off' });
    if (!saved) toggle.checked = !next; // Put it back if the change didn't save.
  });
  return section('Customer emails',
    el('button', {
      type: 'button', class: 'btn btn-sm', disabled: !enabled,
      onclick: () => save(current => api.post(`/repairs/${current.repair_id}/notify`, { type: 'link' }), {
        success: result => `Tracking link emailed to ${result.email.to}`,
      }),
    }, icon('mail'), 'Send tracking link'),
    el('label', { class: 'checkbox' }, toggle, `Email ${repair.email || 'the customer'} when the status changes`),
    enabled ? null : el('p', { class: 'muted' }, 'Email isn’t set up on the server yet, so nothing will be sent. See “Email setup” in the README.'),
  );
}

function editForm(repair) {
  const field = (label, name, value, props = {}) => el('label', { class: `field${props.wide ? ' span-2' : ''}` },
    el('span', { class: props.required ? 'required' : '' }, label),
    props.multiline
      ? el('textarea', { class: 'textarea', name }, value || '')
      : el('input', { class: 'input', name, value: value || '', type: props.type || 'text', required: props.required, maxLength: props.max || 255 }),
  );
  const form = el('form', { class: 'section', novalidate: true },
    el('div', { class: 'section-header' }, el('h3', { class: 'section-title' }, 'Edit customer & device')),
    el('div', { class: 'form-grid' },
      field('Name', 'name', repair.customer_name, { required: true, wide: true }),
      field('Email', 'email', repair.email, { required: true, type: 'email' }),
      field('Phone', 'phone', repair.phone, { type: 'tel', max: 20 }),
      field('Brand', 'brand', repair.brand, { max: 50 }),
      field('Model', 'model', repair.model, { max: 100 }),
      field('Model number', 'model_number', repair.model_number, { max: 50 }),
      field('Serial number', 'serial_number', repair.serial_number, { max: 100 }),
      field('Problem', 'customer_comments', repair.customer_comments, { multiline: true, wide: true }),
    ),
    el('div', { class: 'form-actions' },
      el('button', { type: 'button', class: 'btn', onclick: () => { state.editing = false; renderBody(); } }, 'Cancel'),
      el('button', { type: 'submit', class: 'btn btn-primary' }, 'Save changes'),
    ),
  );
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const value = name => form.elements[name].value.trim();
    if (!value('name') || !value('email')) return toast('Name and email are required.', 'error');
    if (!form.elements.email.checkValidity()) return toast('Enter a valid email address.', 'error');
    const optional = name => value(name) || null;
    const saved = await save(repair => api.patch(`/repairs/${repair.repair_id}`, {
      customer: { name: value('name'), email: value('email'), phone: optional('phone') },
      device: {
        brand: optional('brand'), model: optional('model'),
        model_number: optional('model_number'), serial_number: optional('serial_number'),
      },
      customer_comments: optional('customer_comments'),
    }), { success: 'Repair updated', after: reloadRepair });
    if (saved) {
      state.editing = false;
      renderHeader();
      renderBody();
      hooks.onChanged();
    }
  });
  return form;
}

async function reloadRepair(repair) {
  const fresh = await api.get(`/repairs/${repair.repair_id}`);
  if (state.repair === repair) {
    state.repair = fresh;
  }
}

async function deleteRepair() {
  const repair = state.repair;
  const ok = await confirmDialog({
    title: `Delete repair #${repair.repair_id}?`,
    message: 'Its notes, parts, photos and history are deleted too. This cannot be undone.',
    confirmLabel: 'Delete repair',
    danger: true,
  });
  if (!ok) return;
  const deleted = await exclusive(async () => {
    try {
      await api.delete(`/repairs/${repair.repair_id}`);
      return true;
    } catch (error) {
      toast(error.message, 'error');
      return false;
    }
  });
  if (deleted) {
    toast(`Repair #${repair.repair_id} deleted`, 'success');
    closePanel();
    hooks.onChanged();
  }
}

// ---------- Work: diagnosis + notes ----------
function workTab() {
  const repair = state.repair;

  const diagnosis = el('textarea', { class: 'textarea', 'aria-label': 'Diagnosis', placeholder: 'What did you find? What needs to be done?' }, repair.diagnosis || '');
  const diagnosisForm = el('form', { class: 'note-form' },
    diagnosis,
    el('div', { class: 'form-actions' }, el('button', { type: 'submit', class: 'btn btn-primary btn-sm' }, 'Save diagnosis')),
  );
  diagnosisForm.addEventListener('submit', event => {
    event.preventDefault();
    const value = diagnosis.value.trim() || null;
    save(async repair => {
      await api.patch(`/repairs/${repair.repair_id}/diagnosis`, { diagnosis: value });
      repair.diagnosis = value;
    }, { success: value ? 'Diagnosis saved' : 'Diagnosis cleared' });
  });

  const notes = el('div', { class: 'note-list' });
  const renderNotes = () => {
    const list = [...state.repair.notes].reverse();
    notes.replaceChildren(...(list.length ? list.map(noteView) : [el('p', { class: 'empty' }, 'No notes yet.')]));
  };
  const refreshNotes = async repair => {
    repair.notes = await api.get(`/repairs/${repair.repair_id}/notes`);
    if (state.repair === repair) renderNotes();
  };

  function noteView(note) {
    const view = el('article', { class: `note${note.is_public ? '' : ' is-private'}` });
    const show = () => view.replaceChildren(
      el('div', { class: 'note-meta' },
        el('span', { class: `badge no-dot ${note.is_public ? 'badge-public' : 'badge-private'}` }, note.is_public ? 'Visible to customer' : 'Internal'),
        el('span', { title: note.updated_at ? `Edited ${formatDateTime(note.updated_at)}` : null }, formatDateTime(note.created_at), note.updated_at ? ' · edited' : ''),
        note.is_public && config.emailEnabled ? el('button', {
          type: 'button', class: 'btn btn-ghost btn-sm', title: 'Email this update to the customer',
          onclick: () => save(repair => api.post(`/repairs/${repair.repair_id}/notify`, { type: 'note', note_id: note.note_id }), {
            success: result => `Update emailed to ${result.email.to}`,
          }),
        }, 'Email') : null,
        el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: edit }, 'Edit'),
      ),
      el('p', { class: 'note-body' }, note.body),
    );
    function edit() {
      const text = el('textarea', { class: 'textarea', 'aria-label': 'Note' }, note.body);
      const visible = el('input', { type: 'checkbox', checked: note.is_public });
      const form = el('form', { class: 'note-form' },
        text,
        el('div', { class: 'note-form-actions' },
          el('label', { class: 'checkbox' }, visible, 'Visible to customer'),
          el('div', { class: 'form-actions' },
            el('button', { type: 'button', class: 'btn btn-sm', onclick: show }, 'Cancel'),
            el('button', { type: 'submit', class: 'btn btn-primary btn-sm' }, 'Save'),
          ),
        ),
      );
      form.addEventListener('submit', event => {
        event.preventDefault();
        const bodyText = text.value.trim();
        if (!bodyText) return toast('A note cannot be blank.', 'error');
        save(() => api.patch(`/notes/${note.note_id}`, { body: bodyText, is_public: visible.checked }), { success: 'Note updated', after: refreshNotes });
      });
      view.replaceChildren(form);
      text.focus();
    }
    show();
    return view;
  }

  const newNote = el('textarea', { class: 'textarea', 'aria-label': 'New note', placeholder: 'Add an update…' });
  const newVisible = el('input', { type: 'checkbox', checked: true });
  const newEmail = el('input', { type: 'checkbox', disabled: !config.emailEnabled });
  // Only notes the customer can see may be emailed.
  newVisible.addEventListener('change', () => {
    newEmail.disabled = !newVisible.checked || !config.emailEnabled;
    if (newEmail.disabled) newEmail.checked = false;
  });
  const noteForm = el('form', { class: 'note-form' },
    newNote,
    el('div', { class: 'note-form-actions' },
      el('div', { class: 'note-options' },
        el('label', { class: 'checkbox' }, newVisible, 'Visible to customer'),
        el('label', { class: 'checkbox', title: config.emailEnabled ? null : 'Email isn’t set up on the server' }, newEmail, 'Also email it'),
      ),
      el('button', { type: 'submit', class: 'btn btn-primary btn-sm' }, 'Add note'),
    ),
  );
  noteForm.addEventListener('submit', async event => {
    event.preventDefault();
    const text = newNote.value.trim();
    if (!text) return toast('Write a note first.', 'error');
    const emailIt = newVisible.checked && newEmail.checked;
    let emailError = null;
    const saved = await save(async repair => {
      const note = await api.post(`/repairs/${repair.repair_id}/notes`, { body: text, is_public: newVisible.checked });
      if (!emailIt) return null;
      // The note is saved either way; an email problem is reported separately.
      try {
        return await api.post(`/repairs/${repair.repair_id}/notify`, { type: 'note', note_id: note.note_id });
      } catch (error) {
        emailError = error.message;
        return null;
      }
    }, {
      success: result => (result?.email?.sent ? `Note added · Emailed ${result.email.to}` : 'Note added'),
      after: refreshNotes,
    });
    if (emailError) toast(`The note was saved, but the email didn't send: ${emailError}`, 'error');
    if (saved) { newNote.value = ''; newVisible.checked = true; newEmail.checked = false; newEmail.disabled = !config.emailEnabled; }
  });

  renderNotes();
  return [
    section('Diagnosis', null, diagnosisForm),
    section('Notes', null, noteForm, notes),
  ];
}

// ---------- Parts ----------
function partsTab() {
  const list = el('div', { class: 'part-list' });
  const refreshParts = async repair => {
    repair.parts = await api.get(`/repairs/${repair.repair_id}/parts`);
    if (state.repair === repair) renderParts();
  };
  const statusSelect = value => el('select', { class: 'select select-sm', 'aria-label': 'Part status' },
    PART_STATUSES.map(option => el('option', { value: option, selected: option === value }, option)));
  const quantityInput = value => el('input', {
    class: 'input input-sm', type: 'number', min: '1', max: '2147483647', step: '1', required: true, value: String(value), 'aria-label': 'Quantity',
  });
  const readFields = (name, quantity, status) => {
    const fields = { part_name: name.value.trim(), quantity: Number(quantity.value), status: status.value };
    if (!fields.part_name) { toast('Enter a part name.', 'error'); return null; }
    if (!Number.isInteger(fields.quantity) || fields.quantity < 1) { toast('Quantity must be a whole number of at least 1.', 'error'); return null; }
    return fields;
  };

  function renderParts() {
    const parts = state.repair.parts;
    if (!parts.length) return list.replaceChildren(el('p', { class: 'empty' }, 'No parts added yet.'));
    list.replaceChildren(
      el('div', { class: 'part-row part-head', 'aria-hidden': 'true' }, el('span', {}, 'Part'), el('span', {}, 'Qty'), el('span', {}, 'Status'), el('span', {})),
      ...parts.map(part => {
        const name = el('input', { class: 'input input-sm', value: part.part_name, maxLength: 100, required: true, 'aria-label': 'Part name' });
        const quantity = quantityInput(part.quantity);
        const status = statusSelect(part.status);
        const row = el('form', { class: 'part-row' }, name, quantity, status,
          el('div', { class: 'part-row-actions' },
            el('button', { type: 'submit', class: 'btn btn-ghost btn-sm btn-icon', title: 'Save part', 'aria-label': `Save ${part.part_name}` }, icon('check')),
            el('button', {
              type: 'button', class: 'btn btn-danger-ghost btn-sm btn-icon', title: 'Delete part', 'aria-label': `Delete ${part.part_name}`,
              onclick: async () => {
                const ok = await confirmDialog({ title: `Delete ${part.part_name}?`, message: 'This part is removed from the repair.', confirmLabel: 'Delete part', danger: true });
                if (ok) save(() => api.delete(`/parts/${part.part_id}`), { success: 'Part deleted', after: refreshParts });
              },
            }, icon('trash')),
          ),
        );
        row.addEventListener('submit', event => {
          event.preventDefault();
          const fields = readFields(name, quantity, status);
          if (fields) save(() => api.patch(`/parts/${part.part_id}`, fields), { success: 'Part saved', after: refreshParts });
        });
        return row;
      }),
    );
  }

  const newName = el('input', { class: 'input input-sm', placeholder: 'e.g. Speaker, IPS screen kit', maxLength: 100, required: true, 'aria-label': 'New part name' });
  const newQuantity = quantityInput(1);
  const newStatus = statusSelect('Needed');
  const addForm = el('form', { class: 'part-row' }, newName, newQuantity, newStatus,
    el('button', { type: 'submit', class: 'btn btn-primary btn-sm' }, 'Add'));
  addForm.addEventListener('submit', async event => {
    event.preventDefault();
    const fields = readFields(newName, newQuantity, newStatus);
    if (!fields) return;
    const saved = await save(repair => api.post(`/repairs/${repair.repair_id}/parts`, fields), { success: 'Part added', after: refreshParts });
    if (saved) { newName.value = ''; newQuantity.value = '1'; newStatus.value = 'Needed'; newName.focus(); }
  });

  renderParts();
  return section('Parts', null, list, el('div', { class: 'part-add' }, el('p', { class: 'field-label', style: 'margin-bottom:8px' }, 'Add a part'), addForm));
}

// ---------- Photos ----------
function photosTab() {
  const grid = el('div', { class: 'photo-grid' });
  const fileInput = el('input', { type: 'file', accept: PHOTO_TYPES.join(','), multiple: true, hidden: true });
  const refreshPhotos = async repair => {
    repair.photos = await api.get(`/repairs/${repair.repair_id}/photos`);
    if (state.repair === repair) renderPhotos();
  };

  function renderPhotos() {
    // Only show photos stored by this server's upload route.
    const photos = state.repair.photos.filter(photo => PHOTO_URL.test(photo.image_url));
    if (!photos.length) return grid.replaceChildren(el('p', { class: 'empty', style: 'grid-column:1/-1' }, 'No photos yet.'));
    grid.replaceChildren(...photos.map(photo => el('div', { class: 'photo-tile' },
      el('button', { type: 'button', 'aria-label': `View photo ${photo.photo_id}`, onclick: () => openViewer(photo) },
        el('img', { src: photo.image_url, alt: `Repair photo ${photo.photo_id}`, loading: 'lazy' })),
      el('time', {}, formatDate(photo.date_added)),
      el('button', {
        type: 'button', class: 'photo-delete', title: 'Delete photo', 'aria-label': `Delete photo ${photo.photo_id}`,
        onclick: async () => {
          const ok = await confirmDialog({ title: 'Delete this photo?', message: 'It will no longer appear on the customer tracking page.', confirmLabel: 'Delete photo', danger: true });
          if (ok) save(() => api.delete(`/photos/${photo.photo_id}`), { success: 'Photo deleted', after: refreshPhotos });
        },
      }, icon('trash')),
    )));
  }

  fileInput.addEventListener('change', async () => {
    const files = [...fileInput.files];
    fileInput.value = '';
    if (!files.length) return;
    if (files.some(file => file.size > MAX_PHOTO_BYTES || !PHOTO_TYPES.includes(file.type))) {
      return toast('Choose JPEG, PNG or WebP photos under 5 MB each.', 'error');
    }
    let uploaded = 0;
    await save(async repair => {
      try {
        for (const file of files) {
          const form = new FormData();
          form.append('photo', file);
          await api.post(`/repairs/${repair.repair_id}/photos`, form);
          uploaded++;
        }
      } finally {
        // Reload the saved photos even if only some uploads succeeded.
        await refreshPhotos(repair).catch(() => {});
        if (uploaded && uploaded < files.length) toast(`${uploaded} of ${files.length} photos uploaded.`, 'error');
      }
    }, { success: files.length === 1 ? 'Photo uploaded' : `${files.length} photos uploaded` });
  });

  renderPhotos();
  return section('Photos',
    el('button', { type: 'button', class: 'btn btn-sm', onclick: () => fileInput.click() }, icon('upload'), 'Upload'),
    el('p', { class: 'muted' }, 'Photos are shared on the customer tracking page. JPEG, PNG or WebP, up to 5 MB each.'),
    fileInput,
    grid,
  );
}

function openViewer(photo) {
  viewer.querySelector('#photo-viewer-image').src = photo.image_url;
  viewer.querySelector('#photo-viewer-image').alt = `Repair photo ${photo.photo_id}`;
  viewer.querySelector('#photo-viewer-caption').textContent = `Added ${formatDateTime(photo.date_added)}`;
  viewer.showModal();
}

// ---------- History ----------
function historyTab() {
  const history = [...state.history].reverse();
  if (!history.length) return section('History', null, el('p', { class: 'empty' }, 'No changes recorded.'));
  return section('History', null,
    el('ol', { class: 'timeline' }, history.map(entry => el('li', {},
      el('p', { class: 'timeline-title' }, `${entry.change_type}: ${entry.details || ''}`),
      el('p', { class: 'timeline-time' }, formatDateTime(entry.changed_at)),
    ))),
  );
}

// Refresh the panel after a status change made from the board or the dropdown.
export async function refreshIfOpen(id) {
  if (currentRepairId() === id) await openRepair(id);
}
