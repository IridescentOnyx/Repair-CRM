// Customer tracking page: shows one repair, found by the private code in the address.
import { STATUSES, el, icon, badge, hydrateIcons, formatDate, formatDay, formatDateTime } from './ui.js';

const main = document.getElementById('track');
hydrateIcons();

// Shop details from the server: store address (for policy links) and contact email.
let site = { shopName: 'Retro Byte Meister', shopUrl: null, contactEmail: null };
const siteReady = fetch('/site.json')
  .then(response => (response.ok ? response.json() : null))
  .then(data => { if (data) site = { ...site, ...data }; })
  .catch(() => {})
  .then(showShopLinks);

// Shopify serves every store's policies at these standard addresses.
function showShopLinks() {
  if (!site.shopUrl || !/^https?:\/\//.test(site.shopUrl)) return;
  const shopLink = document.getElementById('shop-link');
  shopLink.href = site.shopUrl;
  shopLink.hidden = false;
  document.getElementById('footer-links').append(
    ...[['Visit our store', ''], ['Refund policy', '/policies/refund-policy'], ['Privacy policy', '/policies/privacy-policy'], ['Terms of service', '/policies/terms-of-service']]
      .map(([label, path]) => el('a', { href: site.shopUrl + path, target: '_blank', rel: 'noopener' }, label)),
  );
}

async function notFound() {
  await siteReady;
  document.title = `Repair not found · ${site.shopName}`;
  main.replaceChildren(el('div', { class: 'surface not-found' },
    el('h1', {}, 'We couldn’t find this repair'),
    site.contactEmail
      ? el('p', {}, 'Please check that you opened the full link we sent you. If it still doesn’t work, contact us at ',
        el('a', { href: `mailto:${site.contactEmail}` }, site.contactEmail), '.')
      : el('p', {}, 'Please check that you opened the full link we sent you. If it still doesn’t work, please contact the shop.'),
  ));
}

function stepper(status) {
  const current = STATUSES.indexOf(status);
  return el('ol', { class: 'stepper surface', 'aria-label': 'Repair progress' }, STATUSES.map((name, index) => {
    const state = index < current ? 'is-complete' : index === current ? 'is-current' : '';
    return el('li', { class: `step ${state}`, 'aria-current': index === current ? 'step' : null },
      el('span', { class: 'step-dot' }, index < current ? icon('check') : String(index + 1)),
      el('span', { class: 'step-label' }, name),
    );
  }));
}

function card(title, ...content) {
  return el('section', { class: 'surface track-card' }, el('h2', {}, title), ...content);
}

function render(repair) {
  const device = [repair.device.brand, repair.device.model].filter(Boolean).join(' ') || repair.device.type;
  document.title = `Repair #${repair.order_number} · ${site.shopName}`;

  const updates = [...repair.notes].reverse();
  const photos = repair.photos.filter(photo => /^\/track\/[a-f0-9]{64}\/photos\/[1-9]\d*$/.test(photo.url));

  const left = el('div', {},
    card('Updates', updates.length
      ? el('ol', { class: 'timeline' }, updates.map(note => el('li', {},
        el('p', { class: 'note-body' }, note.body),
        el('p', { class: 'timeline-time' }, formatDateTime(note.created_at)),
      )))
      : el('p', { class: 'muted' }, 'No updates yet. We’ll post here as work on your device moves along.')),
    photos.length ? card('Photos', el('div', { class: 'photo-grid' }, photos.map(photo => el('div', { class: 'photo-tile' },
      el('a', { href: photo.url, target: '_blank', rel: 'noopener', 'aria-label': 'Open photo full size' },
        el('img', { src: photo.url, alt: `Repair photo from ${formatDate(photo.date_added)}`, loading: 'lazy' })),
      el('time', {}, formatDate(photo.date_added)),
    )))) : null,
  );

  const right = el('div', {},
    card('Details', el('dl', { class: 'facts' },
      el('div', {}, el('dt', {}, 'Device'), el('dd', {}, device)),
      el('div', {}, el('dt', {}, 'Received'), el('dd', {}, formatDate(repair.date_created))),
      repair.expected_done ? el('div', {}, el('dt', {}, 'Expected done'), el('dd', {}, formatDay(repair.expected_done))) : null,
      el('div', {}, el('dt', {}, 'Last updated'), el('dd', {}, formatDateTime(repair.last_updated || repair.date_created))),
    )),
    repair.parts.length ? card('Parts', el('ul', { class: 'parts-simple' }, repair.parts.map(part => el('li', {},
      el('span', {}, part.part_name),
      el('span', { class: 'badge no-dot' }, part.status),
    )))) : null,
  );

  main.replaceChildren(
    el('div', { class: 'track-hero' },
      el('div', {}, el('p', { class: 'eyebrow' }, `Repair #${repair.order_number}`), el('h1', {}, device)),
      badge(repair.status),
    ),
    STATUSES.includes(repair.status) ? stepper(repair.status) : null,
    el('div', { class: 'track-grid' }, left, right),
  );
}

async function load() {
  const token = location.pathname.split('/')[2] || '';
  if (!/^[a-f0-9]{64}$/.test(token)) return notFound();
  try {
    const response = await fetch(`/track/${token}/data`);
    if (!response.ok) return notFound();
    render(await response.json());
  } catch {
    main.replaceChildren(el('div', { class: 'surface not-found' },
      el('h1', {}, 'Something went wrong'),
      el('p', {}, 'We couldn’t load your repair right now. Please refresh the page in a moment.'),
    ));
  }
}

load();
