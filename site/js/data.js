// Loading dictionary data, and saving all of it for offline use.
const cacheName = (version) => `words-${version}`;
const recent = new Map();

async function unpack(response) {
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  // Some hosts unzip files on the way; only unzip what is still zipped.
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return JSON.parse(new TextDecoder().decode(bytes));
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
}

export const loadIndex = async () => unpack(await fetch('data/index.bin'));

const openCache = (version) => ('caches' in self ? caches.open(cacheName(version)).catch(() => null) : null);

async function getFile(version, file, cache) {
  const url = `data/${version}/${file}.bin`;
  const saved = await cache?.match(url);
  if (saved) return saved;
  const response = await fetch(url);
  if (response.ok) await cache?.put(url, response.clone()).catch(() => {});
  return response;
}

export async function loadEntry(version, { file, at }) {
  if (!recent.has(file)) {
    const loading = openCache(version);
    recent.set(file, Promise.resolve(loading).then((c) => getFile(version, file, c)).then(unpack));
    if (recent.size > 8) recent.delete(recent.keys().next().value);
  }
  try {
    return (await recent.get(file))[at];
  } catch (error) {
    recent.delete(file);
    throw error;
  }
}

/** Save every file not saved yet. Calls onProgress(done, total); resolves true when complete. */
export async function saveOffline(version, files, onProgress) {
  const cache = await openCache(version);
  if (!cache) return false;
  for (const name of await caches.keys()) {
    if (name.startsWith('words-') && name !== cacheName(version)) await caches.delete(name);
  }
  const saved = new Set((await cache.keys()).map((r) => new URL(r.url).pathname.split('/').pop()));
  const todo = files.filter((f) => !saved.has(`${f}.bin`));
  let done = files.length - todo.length, failed = false;
  const worker = async () => {
    while (todo.length && !failed) {
      const url = `data/${version}/${todo.shift()}.bin`;
      try {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        await cache.put(url, response);
        onProgress(++done, files.length);
      } catch {
        failed = true;   // offline or out of space: carry on next time the app opens
      }
    }
  };
  if (todo.length) await Promise.all([worker(), worker(), worker(), worker()]);
  if (!failed) navigator.storage?.persist?.().catch(() => {});
  return !failed;
}
