// "New repair" dialog: saves the customer, device and repair in one request.
import { api } from './api.js';
import { exclusive } from './lock.js';
import { DEVICE_TYPES, toast } from './ui.js';

const dialog = document.getElementById('new-repair-dialog');
const form = document.getElementById('new-repair-form');

export function initNewRepair({ onCreated }) {
  document.getElementById('new-repair-button').addEventListener('click', () => {
    dialog.showModal();
    form.elements.name.focus();
  });
  dialog.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', () => dialog.close()));

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const value = name => form.elements[name].value.trim();
    const optional = name => value(name) || null;

    // Point at the first missing or invalid field instead of failing silently.
    for (const name of ['name', 'email', 'type']) {
      const field = form.elements[name];
      if (!field.checkValidity() || !value(name)) {
        field.focus();
        return toast(name === 'email' && value('email') ? 'Enter a valid email address.' : `${field.closest('label').querySelector('span').textContent.trim()} is required.`, 'error');
      }
    }
    if (!DEVICE_TYPES.includes(value('type'))) return toast('Choose a device type.', 'error');

    const submit = form.querySelector('button[type="submit"]');
    const result = await exclusive(async () => {
      submit.disabled = true;
      try {
        return await api.post('/repairs', {
          customer: {
            name: value('name'), email: value('email'), phone: optional('phone'),
            ship_address1: null, ship_address2: null, ship_city: null, ship_state: null, ship_zip: null, ship_country: null,
          },
          device: {
            type: value('type'), brand: optional('brand'), model: optional('model'),
            model_number: optional('model_number'), serial_number: optional('serial_number'),
            region: null, color_edition: null, accessories_in: null, condition: null,
          },
          customer_comments: optional('customer_comments'),
        });
      } catch (error) {
        toast(error.message, 'error');
        return null;
      } finally {
        submit.disabled = false;
      }
    });
    if (!result) return;
    form.reset();
    dialog.close();
    toast(`Repair #${result.repair_id} created`, 'success');
    onCreated(result.repair_id);
  });
}
