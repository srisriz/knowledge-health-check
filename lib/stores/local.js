// "On this device": documents live in this browser's IndexedDB, separated per signed-in user.
import { createDocStore } from "./docstore";

const DB_NAME = "knowledge-health-check";
function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const os = req.result.createObjectStore("docs", { keyPath: "key" });
      os.createIndex("byParent", ["uid", "parent"]);
      os.createIndex("byUser", "uid");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
const wrap = req => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });

export function makeLocalStore(uid) {
  const dbp = openDb();
  const tx = async mode => (await dbp).transaction("docs", mode).objectStore("docs");
  const key = path => `${uid}:${path}`;
  return createDocStore({
    async getDoc(path) { const row = await wrap((await tx("readonly")).get(key(path))); return row ? row.data : null; },
    async putDoc(path, parent, data) { await wrap((await tx("readwrite")).put({ key: key(path), uid, path, parent, data })); },
    async deleteDoc(path) { await wrap((await tx("readwrite")).delete(key(path))); },
    async list(parent) { const rows = await wrap((await tx("readonly")).index("byParent").getAll([uid, parent])); return rows.map(r => ({ path: r.path, data: r.data })); },
    async dumpAll() { const rows = await wrap((await tx("readonly")).index("byUser").getAll(uid)); return rows.map(r => ({ path: r.path, parent: r.parent, data: r.data })); },
    async clearAll() { const os = await tx("readwrite"); const keys = await wrap(os.index("byUser").getAllKeys(uid)); for (const k of keys) await wrap(os.delete(k)); },
  });
}
