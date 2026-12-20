/**
 * Hit-post table for keyword stats (dedup and block attribution), kept in the
 * service worker's IndexedDB rather than chrome.storage: every storage.local
 * write reaches every content script's onChanged listener with old and new
 * value, and this table grows to MAX_POSTS entries only the service worker
 * reads.
 *
 * The table is one record. KeywordStats reads and writes it inside its own
 * serialized update chain, so no transaction spans more than one request.
 */

const DB_NAME = 'threads-blocker';
const STORE = 'keywordStats';
const POSTS_KEY = 'posts';

/**
 * @param {{dbName?: string, idb?: IDBFactory}} [options]
 * @returns {{load: () => Promise<object|undefined>, save: (posts: object) => Promise<void>}}
 */
export function createPostStore({ dbName = DB_NAME, idb = globalThis.indexedDB } = {}) {
  let dbPromise = null;

  function open() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const req = idb.open(dbName, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(STORE);
        req.onsuccess = () => {
          const db = req.result;
          // Closed under us (storage cleared, version change): reopen next time
          db.onclose = () => (dbPromise = null);
          db.onversionchange = () => {
            db.close();
            dbPromise = null;
          };
          resolve(db);
        };
        req.onerror = () => reject(req.error);
      });
      // A failed open must not stick: the next call tries again
      dbPromise.catch(() => (dbPromise = null));
    }
    return dbPromise;
  }

  async function run(mode, request) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = request(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  return {
    load: () => run('readonly', (store) => store.get(POSTS_KEY)),
    save: async (posts) => {
      await run('readwrite', (store) => store.put(posts, POSTS_KEY));
    },
  };
}
