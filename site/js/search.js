// Word lookup over the three lists in data/index.bin. No DOM in here, so it can be tested in Node.

/** Search key: ignores case, accents, hyphens. tools/build_data.py has the same function. */
export function key(s) {
  if (/[^\x20-\x7e]/.test(s)) {
    s = s.replace(/[æÆ]/g, 'ae').replace(/[œŒ]/g, 'oe').replace(/[’‘]/g, "'")
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }
  return s.toLowerCase().replace(/[\s\-_]+/g, ' ').trim();
}

function lowerBound(keys, k) {
  let lo = 0, hi = keys.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (keys[mid] < k) lo = mid + 1; else hi = mid;
  }
  return lo;
}

/** Edit distance where swapping two neighbouring letters is one edit. Returns max + 1 once over max. */
export function distance(a, b, max) {
  const n = b.length;
  if (Math.abs(a.length - n) > max || n >= rows[0].length) return max + 1;
  let [before, prev, row] = rows;
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    const ca = a.charCodeAt(i - 1);
    let best = row[0] = i;
    for (let j = 1; j <= n; j++) {
      const cb = b.charCodeAt(j - 1);
      let d = prev[j - 1] + (ca === cb ? 0 : 1);
      if (prev[j] + 1 < d) d = prev[j] + 1;
      if (row[j - 1] + 1 < d) d = row[j - 1] + 1;
      if (i > 1 && j > 1 && ca === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === cb && before[j - 2] + 1 < d) d = before[j - 2] + 1;
      row[j] = d;
      if (d < best) best = d;
    }
    if (best > max) return max + 1;
    [before, prev, row] = [prev, row, before];
  }
  return prev[n];
}
const rows = [0, 1, 2].map(() => new Uint16Array(256));   // reused: this runs on 180,000 words per search

/** Base words an inflected form might come from: "smartphones" -> smartphone. */
function stems(k) {
  const out = [];
  const cut = (suffix, ...ends) => {
    if (k.length - suffix.length < 2 || !k.endsWith(suffix)) return;
    const base = k.slice(0, -suffix.length);
    for (const end of ends) out.push(base + end);
    if (ends.includes('e') && /([b-df-hj-np-tv-z])\1$/.test(base)) out.push(base.slice(0, -1));
  };
  cut("'s", '');
  cut('ies', 'y', 'ie');
  cut('es', '', 'e');
  cut('s', '');
  cut('ied', 'y');
  cut('ed', '', 'e');
  cut('ying', 'ie');
  cut('ing', '', 'e');
  cut('ier', 'y');
  cut('er', '', 'e');
  cut('iest', 'y');
  cut('est', '', 'e');
  cut('ily', 'y');
  cut('ly', '', 'le');
  return out;
}

export class Dictionary {
  constructor(index) {
    this.version = index.version;
    this.lists = ['webster', 'modern'].map((source) => {
      const words = index[source].words.split('\n');
      return { source, words, keys: words.map(key), shards: index[source].shards, common: index[source].common };
    });
    const forms = index.forms.split('\n').map((line) => line.split('\t'));
    this.forms = { words: forms.map((f) => f[0]), keys: forms.map((f) => key(f[0])), targets: forms.map((f) => f.slice(1)) };
  }

  /** Where the text of an entry lives: [{ source, word, file, at }], 1913 first. */
  find(word) {
    const k = key(word), found = [];
    for (const { source, words, keys, shards } of this.lists) {
      const i = lowerBound(keys, k);
      if (!k || keys[i] !== k) continue;
      let s = lowerBound(shards, i + 1) - 1;
      found.push({ source, word: words[i], file: `${source[0]}${String(s).padStart(3, '0')}`, at: i - shards[s] });
    }
    return found;
  }

  /** Headwords in the 1913 book that list this word as a form or phrase: "gone" -> ["Go"]. */
  formOf(word) {
    const k = key(word), i = lowerBound(this.forms.keys, k);
    return k && this.forms.keys[i] === k ? this.forms.targets[i] : [];
  }

  /** The best entry for exactly what was typed (or its base word), or null. */
  resolve(query) {
    const [hit] = this.find(query);
    if (hit) return hit.word;
    const [target] = this.formOf(query);
    if (target) return target;
    for (const stem of stems(key(query))) {
      const [base] = this.find(stem);
      if (base) return base.word;
    }
    return null;
  }

  /** Results for the search box: { matches, guesses }, each [{ word, source, via? }]. */
  search(query, limit = 40) {
    const k = key(query);
    if (!k) return { matches: [], guesses: [] };
    const rows = [];
    for (const { source, words, keys } of this.lists) {
      for (let i = lowerBound(keys, k), n = 0; n < limit && keys[i]?.startsWith(k); i++, n++) {
        rows.push({ word: words[i], source, k: keys[i] });
      }
    }
    for (let i = lowerBound(this.forms.keys, k), n = 0; n < limit && this.forms.keys[i]?.startsWith(k); i++, n++) {
      rows.push({ word: this.forms.targets[i][0], source: 'webster', via: this.forms.words[i], k: this.forms.keys[i] });
    }
    rows.sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : (a.via ? 1 : 0) - (b.via ? 1 : 0)));
    const seen = new Set();
    const matches = rows.filter((r) => !seen.has(r.k) && seen.add(r.k)).slice(0, limit);
    if (matches[0]?.k !== k) {
      const base = this.resolve(query);
      if (base) matches.unshift({ word: base, source: this.find(base)[0]?.source ?? 'webster', k: key(base) });
    }
    return { matches, guesses: matches.length < 3 ? this.guess(k, new Set(matches.map((m) => m.k))) : [] };
  }

  /** Close spellings, best first. */
  guess(k, skip = new Set(), limit = 8) {
    if (k.length < 3) return [];
    let max = k.length <= 4 ? 1 : k.length <= 8 ? 2 : 3;
    const out = [];
    skip = new Set(skip);
    for (const { source, words, keys, common } of this.lists) {
      for (let i = 0; i < keys.length; i++) {
        if (Math.abs(keys[i].length - k.length) > max) continue;
        const d = distance(k, keys[i], max);
        if (d > max || skip.has(keys[i])) continue;
        // Among equally close words prefer everyday ones that start the same way.
        const usual = common ? Math.min(3, +common[i]) : 0;
        const score = d * 4 + (keys[i][0] === k[0] ? 0 : 3) + (3 - usual) + (common ? 0 : 1);
        skip.add(keys[i]);   // most words are in both lists; the 1913 one is listed
        out.push({ word: words[i], source, k: keys[i], score });
      }
    }
    return out.sort((a, b) => a.score - b.score || (a.k < b.k ? -1 : 1)).slice(0, limit);
  }
}
