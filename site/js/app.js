import { Dictionary } from './search.js';
import { loadIndex, loadEntry, saveOffline } from './data.js';
import * as store from './store.js';

const $ = (id) => document.getElementById(id);
const input = $('q'), view = $('view'), clearButton = $('clear');
const LABEL = { webster: 'Webster’s, 1913', modern: 'Modern' };

let dictionary, tab = 'history', shown = 0;

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

const linkTo = (word) => `#/${encodeURIComponent(word)}`;
const wordInAddress = () => {
  try { return decodeURIComponent(location.hash.replace(/^#\/?/, '')); } catch { return ''; }
};

// --------------------------------------------------------------- word lists

function row({ word, via, source }, onRemove) {
  const link = el('a', { href: linkTo(word) }, el('span', { className: 'word', textContent: via ?? word }));
  if (via) link.append(el('span', { className: 'via', textContent: `under ${word}` }));
  if (source === 'modern') link.append(el('span', { className: 'tag', textContent: 'Modern' }));
  const item = el('li', {}, link);
  if (onRemove) {
    const button = el('button', { className: 'remove', textContent: '×', onclick: onRemove });
    button.setAttribute('aria-label', `Remove ${word}`);
    item.append(button);
  }
  return item;
}

const list = (rows) => el('ul', { className: 'words' }, ...rows);

function showHome() {
  document.title = 'Unabridged';
  const tabs = el('div', { className: 'tabs' }, ...[['history', 'Recent'], ['favorites', 'Favorites']].map(([name, label]) => {
    const button = el('button', { textContent: label, onclick: () => { tab = name; showHome(); } });
    button.setAttribute('aria-pressed', String(tab === name));
    return button;
  }));
  const words = store.read(tab);
  const rows = words.map((word) => row(
    { word, source: dictionary.find(word)[0]?.source },
    () => { store.remove(tab, word); showHome(); },
  ));
  const empty = tab === 'history' ? 'Words you look up will be listed here.' : 'Tap the star on a word to keep it here.';
  view.replaceChildren(tabs, rows.length ? list(rows) : el('p', { className: 'empty', textContent: empty }));
  if (tab === 'history' && rows.length) {
    view.append(el('button', {
      className: 'clear-all', textContent: 'Clear recent words',
      onclick: () => { if (confirm('Clear all recent words?')) { store.clear('history'); showHome(); } },
    }));
  }
  const about = $('about').content.cloneNode(true);
  view.append(about);
}

function showResults() {
  const { matches, guesses } = dictionary.search(input.value);
  const parts = [];
  if (matches.length) parts.push(list(matches.map((m) => row(m))));
  if (guesses.length) {
    parts.push(el('h2', { className: 'label', textContent: 'Did you mean' }), list(guesses.map((g) => row(g))));
  }
  if (!parts.length) parts.push(el('p', { className: 'empty', textContent: `Nothing found for “${input.value.trim()}”.` }));
  view.replaceChildren(...parts);
  scrollTo(0, 0);
}

// ------------------------------------------------------------------ entries

function starButton(word) {
  const button = el('button', { className: 'star' });
  const draw = () => {
    const on = store.has('favorites', word);
    button.textContent = on ? '★' : '☆';
    button.setAttribute('aria-pressed', String(on));
    button.setAttribute('aria-label', on ? `Remove ${word} from favorites` : `Add ${word} to favorites`);
  };
  button.onclick = () => {
    (store.has('favorites', word) ? store.remove : store.add)('favorites', word);
    draw();
  };
  draw();
  return button;
}

async function showEntry(asked) {
  const turn = ++shown;
  const word = dictionary.resolve(asked);
  if (!word) {
    input.value = asked;
    clearButton.hidden = false;
    return showResults();
  }
  const places = dictionary.find(word);
  let texts;
  try {
    texts = await Promise.all(places.map((p) => loadEntry(dictionary.version, p)));
  } catch {
    if (turn !== shown) return;
    view.replaceChildren(el('p', { className: 'empty', textContent: 'This word isn’t saved on your phone yet, and there’s no connection.' }),
      el('button', { className: 'clear-all', textContent: 'Try again', onclick: () => showEntry(asked) }));
    return;
  }
  if (turn !== shown) return;       // the reader has already moved on

  document.title = word;
  store.add('history', word);
  const article = el('article', {}, el('div', { className: 'title' }, el('h1', { textContent: word }), starButton(word)));
  const others = dictionary.formOf(word).filter((w) => w !== word);
  if (others.length) {
    article.append(el('p', { className: 'also' }, `${places[0].source === 'webster' ? 'See also' : 'In the 1913 dictionary, see'} `, ...others.flatMap((w, i) => [i ? ', ' : '', el('a', { href: linkTo(w), textContent: w })])));
  }
  places.forEach(({ source }, i) => {
    const text = el('div', { className: `text ${source}`, innerHTML: texts[i] });
    for (const a of text.querySelectorAll('a')) a.href = linkTo(a.textContent.replace(/\s+/g, ' ').trim());
    const note = source === 'webster' ? LABEL.webster
      : places.length > 1 ? 'Modern definition' : others.length ? LABEL.modern : `${LABEL.modern} definition: not in the 1913 dictionary`;
    article.append(el('p', { className: `source ${source}`, textContent: note }), text);
  });
  view.replaceChildren(article);
  scrollTo(0, history.state?.y ?? 0);
}

// --------------------------------------------------------------- navigation

function route() {
  const word = wordInAddress();
  input.value = word;
  clearButton.hidden = !word;
  $('home').hidden = !word;
  if (word) return showEntry(word);
  shown++;
  showHome();
  scrollTo(0, history.state?.y ?? 0);
}

function open(word) {
  input.blur();
  if (wordInAddress() === word) route(); else location.hash = linkTo(word);
}

let saveScroll;
addEventListener('scroll', () => {
  clearTimeout(saveScroll);
  const at = location.href;
  saveScroll = setTimeout(() => { if (at === location.href) history.replaceState({ y: scrollY }, ''); }, 120);
}, { passive: true });

let typing;
input.addEventListener('input', () => {
  clearButton.hidden = !input.value;
  clearTimeout(typing);
  shown++;
  typing = setTimeout(() => (input.value.trim() ? showResults() : showHome()), 70);
});
input.addEventListener('focus', () => input.select());

$('search').addEventListener('submit', (event) => {
  event.preventDefault();
  clearTimeout(typing);
  const query = input.value.trim();
  if (!query) return;
  const word = dictionary.resolve(query);
  if (word) return open(word);
  showResults();
  input.blur();
});
clearButton.addEventListener('click', () => {
  input.value = '';
  clearButton.hidden = true;
  shown++;
  showHome();
  input.focus();
});
$('home').addEventListener('click', () => { location.hash = ''; });
view.addEventListener('click', (event) => {
  // A tapped word that is already the current address would not fire hashchange.
  const link = event.target.closest('a[href^="#/"]');
  if (link && link.getAttribute('href') === location.hash) { event.preventDefault(); route(); }
  if (link) input.blur();
});
addEventListener('hashchange', route);

// ------------------------------------------------------------------ startup

async function keepOffline() {
  const files = dictionary.lists.flatMap(({ source, shards }) => shards.map((_, i) => `${source[0]}${String(i).padStart(3, '0')}`));
  const bar = $('progress');
  const complete = await saveOffline(dictionary.version, files, (done, total) => {
    bar.hidden = false;
    bar.textContent = `Saving for offline use: ${Math.floor((done / total) * 100)}%`;
  });
  if (complete) bar.hidden = true;
  else if (!bar.hidden) bar.textContent = 'Offline download paused. It resumes next time you open the app.';
}

try {
  dictionary = new Dictionary(await loadIndex());
  input.disabled = false;
  route();
  keepOffline().catch(() => {});
} catch (error) {
  console.error(error);
  view.replaceChildren(el('p', { className: 'empty', textContent: 'The dictionary couldn’t load. Check your connection and reopen the app.' }));
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
