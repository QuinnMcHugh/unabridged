// History and favourites, kept on this device only.
const LIMIT = { history: 500, favorites: Infinity };

export function read(name) {
  try {
    const list = JSON.parse(localStorage.getItem(name));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function write(name, list) {
  try {
    localStorage.setItem(name, JSON.stringify(list.slice(0, LIMIT[name])));
  } catch { /* storage full or blocked: the dictionary itself still works */ }
}

export const has = (name, word) => read(name).includes(word);
export const remove = (name, word) => write(name, read(name).filter((w) => w !== word));
export const add = (name, word) => write(name, [word, ...read(name).filter((w) => w !== word)]);
export const clear = (name) => write(name, []);
