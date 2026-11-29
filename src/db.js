// Tiny promise wrapper around IndexedDB. One database with two stores: `tasks` (keyed by
// task id) and `settings` (small values such as the team list, keyed by name).
// Writes resolve only when the transaction commits, so "saved" means saved.

import { APP } from './config.js';

const STORE = 'tasks';
const SETTINGS = 'settings';
const VERSION = 2; // 1: tasks. 2: adds settings.
let dbPromise = null;

export function openDB(name = APP.dbName) {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(name, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'id' });
        store.createIndex('completedAt', 'completedAt'); // null values aren't indexed: only completed tasks
      }
      if (!db.objectStoreNames.contains(SETTINGS)) db.createObjectStore(SETTINGS, { keyPath: 'key' });
    };
    req.onsuccess = () => {
      const db = req.result;
      // If a newer version of the app opens the DB in another tab, step aside.
      db.onversionchange = () => { db.close(); dbPromise = null; };
      resolve(db);
    };
    req.onerror = () => { dbPromise = null; reject(req.error); };
    // An older copy still has the database open. It closes itself on 'versionchange'
    // (above), after which this open continues, so just wait.
    req.onblocked = () => console.warn('Waiting for another open copy of the app to close the database');
  });
  return dbPromise;
}

async function run(mode, work, storeName = STORE) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    let result;
    const req = work(store);
    if (req) req.onsuccess = () => { result = req.result; };
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('Transaction aborted'));
  });
}

export const getAllTasks = () => run('readonly', (s) => s.getAll());
export const putTask = (task) => run('readwrite', (s) => { s.put(task); });
export const deleteTask = (id) => run('readwrite', (s) => { s.delete(id); });
/** Several writes in one transaction: all or nothing. */
export const putTasks = (tasks) => run('readwrite', (s) => { for (const t of tasks) s.put(t); });

/** A saved setting's value, or `fallback` if it was never set. */
export const getSetting = async (key, fallback = null) =>
  (await run('readonly', (s) => s.get(key), SETTINGS))?.value ?? fallback;
export const putSetting = (key, value) => run('readwrite', (s) => { s.put({ key, value }); }, SETTINGS);
