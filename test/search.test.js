// node --test    (uses the real data in site/data)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { Dictionary, key, distance } from '../site/js/search.js';

const load = (path) => JSON.parse(gunzipSync(readFileSync(new URL(`../site/data/${path}`, import.meta.url))));
const index = load('index.bin');
const dict = new Dictionary(index);
const text = ({ file, at }) => load(`${index.version}/${file}.bin`)[at];

test('word lists are sorted by the same key the app searches with', () => {
  for (const { keys } of [...dict.lists, dict.forms]) {
    for (let i = 1; i < keys.length; i++) assert.ok(keys[i - 1] < keys[i], `${keys[i - 1]} / ${keys[i]}`);
  }
});

test('every data file listed in the index exists', () => {
  const files = readdirSync(new URL(`../site/data/${index.version}`, import.meta.url));
  assert.equal(files.length, index.webster.shards.length + index.modern.shards.length);
});

test('a lookup lands on the right entry, including at file boundaries', () => {
  for (const { words, shards } of dict.lists) {
    for (const i of [0, shards[1] - 1, shards[1], shards.at(-1), words.length - 1]) {
      const plain = text(dict.find(words[i])[0]).replace(/<[^>]+>/g, '').normalize('NFD').replace(/[^A-Za-z0-9]/g, '').toLowerCase();
      const want = words[i].normalize('NFD').replace(/[^A-Za-z0-9]/g, '').toLowerCase();
      assert.ok(plain.startsWith(want), `${words[i]} -> ${plain.slice(0, 60)}`);
    }
  }
  assert.match(text(dict.find('sublime')[0]), /emotion of awe, adoration, veneration/);
});

test('1913 comes first, with the modern entry after it', () => {
  for (const w of ['sublime', 'computer']) {
    assert.deepEqual(dict.find(w).map((p) => p.source), ['webster', 'modern'], w);
  }
  assert.match(text(dict.find('computer')[1]), /machine/);
  for (const w of ['television', 'flummox', 'smartphone', 'penicillin', 'airplane']) {
    assert.deepEqual(dict.find(w).map((p) => p.source), ['modern'], w);
  }
});

test('later additions to the transcription are left out of the 1913 text', () => {
  assert.doesNotMatch(text(dict.find('computer')[0]), /electronic/);
});

test('inflected forms and phrases lead to their entry', () => {
  for (const [typed, want] of [['sublimest', 'Sublime'], ['abaci', 'Abacus'], ['smartphones', 'smartphone'],
    ['abacus harmonicus', 'Abacus'], ['SUBLIME', 'Sublime'], ['encyclopaedia', 'Encyclopaedia']]) {
    assert.equal(key(dict.resolve(typed) ?? ''), key(want), typed);
  }
  assert.equal(dict.resolve('zzxqj'), null);
});

test('misspellings suggest the intended word', () => {
  for (const [typed, want] of [['definately', 'definitely'], ['recieve', 'receive'], ['neccessary', 'necessary'],
    ['seperate', 'separate'], ['accomodate', 'accommodate'], ['rythm', 'rhythm'], ['melancoly', 'melancholy'], ['sublme', 'sublime'],
    ['mischievious', 'mischievous'], ['televison', 'television']]) {
    const { guesses } = dict.search(typed);
    assert.ok(guesses.slice(0, 4).some((g) => key(g.word) === want), `${typed}: ${guesses.map((g) => g.word)}`);
  }
});

test('a word in both lists is offered once', () => {
  const { matches } = dict.search('comput');
  assert.equal(new Set(matches.map((m) => key(m.word) + (m.via ?? ''))).size, matches.length);
  assert.equal(matches.find((m) => m.word === 'Computer').source, 'webster');
  const { guesses } = dict.search('definately');
  assert.equal(new Set(guesses.map((g) => key(g.word))).size, guesses.length);
});

test('edit distance', () => {
  assert.equal(distance('recieve', 'receive', 2), 1);
  assert.equal(distance('abc', 'abc', 1), 0);
  assert.equal(distance('abc', 'xyz', 2), 3);
});

test('search is quick', () => {
  const start = performance.now();
  dict.search('definately');
  assert.ok(performance.now() - start < 1000);
});
