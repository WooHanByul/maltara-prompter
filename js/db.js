// 기기 안 저장소 (IndexedDB)
let opening;
function open() {
  opening ||= new Promise((resolve, reject) => {
    const r = indexedDB.open('maltara', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('scripts', { keyPath: 'id' });
      r.result.createObjectStore('fonts', { keyPath: 'name' });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return opening;
}

async function run(store, mode, action) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = action(tx.objectStore(store));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

export const all = (store) => run(store, 'readonly', (s) => s.getAll());
export const put = (store, value) => run(store, 'readwrite', (s) => s.put(value));
export const remove = (store, key) => run(store, 'readwrite', (s) => s.delete(key));
