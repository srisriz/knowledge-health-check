// A small document store with the same calls the app already uses (doc/collection, get/set/update/delete,
// orderBy/limit, onSnapshot). Storage itself is delegated to an adapter, so the same app code runs on
// browser storage (this device) or on Supabase (the server).
//
// adapter: { getDoc(path) -> data|null, putDoc(path, parent, data), deleteDoc(path), list(parent) -> [{path, data}],
//            dumpAll() -> [{path, parent, data}], clearAll() }

const parentOf = path => path.split("/").slice(0, -1).join("/");
const lastSeg = path => path.split("/").at(-1);
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now()).replace(/-/g, "").slice(0, 20);
const frozen = v => (v == null ? v : JSON.parse(JSON.stringify(v)));
const asDocSnap = (path, data) => ({ id: lastSeg(path), exists: data != null, data: () => frozen(data ?? undefined), metadata: { fromCache: false, hasPendingWrites: false } });
const err = (code, message) => Object.assign(new Error(message), { code });

export function createDocStore(adapter) {
  const listeners = new Set();
  const changed = path => { for (const l of listeners) if (l.match(path)) l.fire(); };

  function docRef(path) {
    const segs = path.split("/");
    if (segs.length % 2 !== 0 || segs.some(s => !s)) throw new TypeError(`Not a document path: ${path}`);
    return {
      id: lastSeg(path), path,
      async get() { return asDocSnap(path, await adapter.getDoc(path)); },
      async set(data) {
        if (!data || typeof data !== "object" || Array.isArray(data)) throw err("invalid_argument", "Document must be an object");
        if (JSON.stringify(data).length > 262144) throw err("invalid_argument", "Document is over 256 KiB");
        await adapter.putDoc(path, parentOf(path), frozen(data)); changed(path);
      },
      async update(data) {
        const cur = await adapter.getDoc(path);
        if (cur == null) throw err("invalid_argument", "Document does not exist");
        await adapter.putDoc(path, parentOf(path), { ...cur, ...frozen(data) }); changed(path);
      },
      async delete() { await adapter.deleteDoc(path); changed(path); },
      collection(sub) { return collectionRef(`${path}/${sub}`); },
      onSnapshot(next, onError) {
        const l = { match: p => p === path, fire: () => this.get().then(next, e => onError?.(e)) };
        listeners.add(l); l.fire();
        return () => listeners.delete(l);
      },
    };
  }

  function collectionRef(path, q = {}) {
    if (path.split("/").length % 2 !== 1) throw new TypeError(`Not a collection path: ${path}`);
    const run = async () => {
      let rows = await adapter.list(path);
      if (q.where) rows = rows.filter(r => q.where.every(([f, op, v]) => compare(r.data?.[f], op, v)));
      if (q.order) {
        const [f, dir] = q.order;
        rows.sort((a, b) => { const x = a.data?.[f], y = b.data?.[f]; if (x === y) return 0; if (x === undefined) return 1; if (y === undefined) return -1; return (x < y ? -1 : 1) * (dir === "desc" ? -1 : 1); });
      } else rows.sort((a, b) => lastSeg(a.path).localeCompare(lastSeg(b.path)));
      if (q.limit) rows = rows.slice(0, q.limit);
      const docs = rows.map(r => asDocSnap(r.path, r.data));
      return { docs, size: docs.length, empty: !docs.length, docChanges: () => docs.map((doc, i) => ({ type: "added", doc, oldIndex: -1, newIndex: i })), metadata: { fromCache: false, hasPendingWrites: false } };
    };
    return {
      path,
      doc(id) { return docRef(`${path}/${id || newId()}`); },
      async add(data) { const r = this.doc(); await r.set(data); return r; },
      where(f, op, v) { return collectionRef(path, { ...q, where: [...(q.where || []), [f, op, v]] }); },
      orderBy(f, dir = "asc") { return collectionRef(path, { ...q, order: [f, dir] }); },
      limit(n) { return collectionRef(path, { ...q, limit: n }); },
      get: run,
      onSnapshot(next, onError) {
        let pending = false;
        const fire = () => { if (pending) return; pending = true; queueMicrotask(() => { pending = false; run().then(next, e => onError?.(e)); }); };
        const l = { match: p => parentOf(p) === path, fire };
        listeners.add(l); fire();
        return () => listeners.delete(l);
      },
    };
  }

  return {
    doc: docRef,
    collection: p => collectionRef(p),
    dumpAll: () => adapter.dumpAll(),
    clearAll: () => adapter.clearAll(),
    async restore(rows) { for (const r of rows) await adapter.putDoc(r.path, r.parent ?? parentOf(r.path), r.data); },
  };
}

function compare(a, op, b) {
  switch (op) {
    case "==": return a === b; case "!=": return a !== b;
    case "<": return a < b; case "<=": return a <= b; case ">": return a > b; case ">=": return a >= b;
    case "in": return Array.isArray(b) && b.includes(a); case "not-in": return Array.isArray(b) && !b.includes(a);
    case "array-contains": return Array.isArray(a) && a.includes(b);
    default: return false;
  }
}
