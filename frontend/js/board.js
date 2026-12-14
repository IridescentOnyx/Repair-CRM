// The status board: one column per repair status, with search and drag-and-drop.
import { STATUSES, el, statusClass, timeAgo } from './ui.js';

const board = document.getElementById('board');
const search = document.getElementById('search');

let repairs = [];
let activeId = null;
let handlers = { onOpen() {}, onMove() {} };

export function initBoard({ onOpen, onMove }) {
  handlers = { onOpen, onMove };
  document.getElementById('search-form').addEventListener('submit', event => event.preventDefault());
  search.addEventListener('input', render);

  for (const status of STATUSES) {
    const list = el('div', { class: 'column-list', dataset: { status } });
    const column = el('section', { class: `column ${statusClass(status)}`, 'aria-label': status },
      el('h2', { class: 'column-header' }, status, el('span', { class: 'column-count' }, '0')),
      list,
    );
    // Dropping a card asks the app to save the new status. The card only moves after it saves.
    column.addEventListener('dragover', event => {
      if (!event.dataTransfer.types.includes('application/x-repair-id')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      column.classList.add('drop-target');
    });
    column.addEventListener('dragleave', event => {
      if (!column.contains(event.relatedTarget)) column.classList.remove('drop-target');
    });
    column.addEventListener('drop', event => {
      event.preventDefault();
      column.classList.remove('drop-target');
      const id = Number(event.dataTransfer.getData('application/x-repair-id'));
      const repair = repairs.find(item => item.repair_id === id);
      if (repair && repair.status !== status) handlers.onMove(id, status);
    });
    board.append(column);
  }
}

export function setRepairs(list) {
  repairs = list;
  render();
}

export function getRepair(id) {
  return repairs.find(repair => repair.repair_id === id);
}

export function setActive(id) {
  activeId = id;
  board.querySelectorAll('.repair-card').forEach(card => {
    card.classList.toggle('active', Number(card.dataset.id) === id);
  });
}

function deviceName(repair) {
  return [repair.brand, repair.model].filter(Boolean).join(' ') || repair.type || 'Device';
}

function matches(repair, query) {
  if (!query) return true;
  const text = `#${repair.repair_id} ${repair.repair_id} ${repair.customer} ${repair.brand || ''} ${repair.model || ''} ${repair.type || ''} ${repair.status}`;
  return text.toLowerCase().includes(query);
}

function card(repair) {
  const node = el('button', {
    type: 'button',
    class: `repair-card${repair.repair_id === activeId ? ' active' : ''}`,
    draggable: true,
    dataset: { id: repair.repair_id },
    'aria-label': `Repair #${repair.repair_id}, ${deviceName(repair)} for ${repair.customer}`,
    onclick: () => handlers.onOpen(repair.repair_id),
  },
    el('span', { class: 'repair-card-top' },
      el('span', { class: 'repair-card-id' }, `#${repair.repair_id}`),
      el('span', { class: 'repair-card-age', title: new Date(repair.date_created).toLocaleString() }, timeAgo(repair.date_created)),
    ),
    el('span', { class: 'repair-card-device' }, deviceName(repair)),
    el('span', { class: 'repair-card-customer' }, repair.customer),
  );
  node.addEventListener('dragstart', event => {
    event.dataTransfer.setData('application/x-repair-id', String(repair.repair_id));
    event.dataTransfer.effectAllowed = 'move';
    node.classList.add('dragging');
  });
  node.addEventListener('dragend', () => node.classList.remove('dragging'));
  return node;
}

function render() {
  const query = search.value.trim().toLowerCase().replace(/^#/, '');
  // Newest repairs first within each column.
  const visible = repairs.filter(repair => matches(repair, query)).sort((a, b) => b.repair_id - a.repair_id);
  for (const column of board.querySelectorAll('.column')) {
    const list = column.querySelector('.column-list');
    const items = visible.filter(repair => repair.status === list.dataset.status);
    column.querySelector('.column-count').textContent = items.length;
    list.replaceChildren(...(items.length
      ? items.map(card)
      : [el('p', { class: 'column-empty' }, query ? 'No matches' : 'No repairs')]));
  }
}
