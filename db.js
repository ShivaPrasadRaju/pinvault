(() => {
  let connection;
  function open() {
    return connection ||= new Promise((resolve, reject) => {
      const request = indexedDB.open('pinvault', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('cache');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  async function run(mode, op) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('cache', mode);
      const request = op(tx.objectStore('cache'));
      tx.oncomplete = () => resolve(request?.result);
      tx.onabort = () => reject(tx.error || new Error('Local storage unavailable.'));
    });
  }
  globalThis.VaultDB = {
    get: key => run('readonly', db => db.get(key)),
    put: (key, value) => run('readwrite', db => db.put(value, key)),
    remove: (...keys) => run('readwrite', db => { for (const key of keys) db.delete(key); }),
    keys: () => run('readonly', db => db.getAllKeys())
  };
})();
