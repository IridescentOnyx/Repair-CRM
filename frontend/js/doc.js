// Policy pages: in-page search, plus building the Terms of Service from its text file.
import { el, hydrateIcons } from './ui.js';

const article = document.getElementById('doc-article');
const nav = document.getElementById('doc-nav');
const form = document.getElementById('doc-search');
const input = document.getElementById('doc-search-input');
const status = document.getElementById('doc-search-status');

hydrateIcons();

// "SECTION 1 - ACCESS AND ACCOUNT" -> "1. Access and account"
function shortTitle(heading) {
  const match = heading.match(/^SECTION\s+(\d+)\s*-\s*(.+)$/i);
  const text = match ? match[2] : heading;
  const sentence = text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();
  return match ? `${match[1]}. ${sentence}` : sentence;
}

// The terms file is plain text: blocks separated by blank lines, the first line of each is its heading.
async function loadTerms(source) {
  try {
    const response = await fetch(source);
    if (!response.ok) throw new Error('Unable to load terms');
    const blocks = (await response.text()).trim().split(/\n\s*\n/);
    blocks.shift(); // The document title, already shown as the page heading.
    const links = [];
    const sections = blocks.map((block, index) => {
      const lines = block.split('\n').map(line => line.trim()).filter(Boolean);
      const heading = lines.shift();
      const id = index === 0 ? 'overview' : `section-${index}`;
      links.push(el('a', { href: `#${id}` }, shortTitle(heading)));
      return el('section', { id }, el('h2', {}, shortTitle(heading)), lines.map(line => el('p', {}, line)));
    });
    article.replaceChildren(...sections);
    nav.replaceChildren(...links);
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  } catch {
    article.replaceChildren(el('p', {}, 'The terms could not be loaded. Please refresh the page and try again.'));
  }
}

let highlighted = null;
form.addEventListener('submit', event => {
  event.preventDefault();
  highlighted?.classList.remove('doc-match');
  highlighted = null;
  const query = input.value.trim().toLowerCase();
  if (!query) {
    status.hidden = true;
    return;
  }
  const match = [...article.querySelectorAll('h2, p, li')].find(node => node.textContent.toLowerCase().includes(query));
  status.hidden = false;
  status.textContent = match ? 'Showing the first match.' : `No results for “${input.value.trim()}”.`;
  if (match) {
    match.classList.add('doc-match');
    highlighted = match;
    match.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
});

if (article.dataset.source) loadTerms(article.dataset.source);
