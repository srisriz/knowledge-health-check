// "On the server": documents live in Supabase (table kv_docs), private to each user by row-level security.
import { createDocStore } from "./docstore";

const fail = (error) => { const e = new Error(error.message || "Storage error"); e.code = /quota|limit/i.test(error.message || "") ? "quota_exceeded" : "unavailable"; throw e; };

export function makeServerStore(supabase) {
  const table = () => supabase.from("kv_docs");
  return createDocStore({
    async getDoc(path) { const { data, error } = await table().select("data").eq("path", path).maybeSingle(); if (error) fail(error); return data ? data.data : null; },
    async putDoc(path, parent, data) { const { error } = await table().upsert({ path, parent, data, updated_at: new Date().toISOString() }, { onConflict: "user_id,path" }); if (error) fail(error); },
    async deleteDoc(path) { const { error } = await table().delete().eq("path", path); if (error) fail(error); },
    async list(parent) { const { data, error } = await table().select("path,data").eq("parent", parent); if (error) fail(error); return data || []; },
    async dumpAll() {
      const out = []; const page = 500;
      for (let from = 0; ; from += page) {
        const { data, error } = await table().select("path,parent,data").order("path").range(from, from + page - 1);
        if (error) fail(error); out.push(...(data || [])); if (!data || data.length < page) break;
      }
      return out;
    },
    async clearAll() { const { data: { user } } = await supabase.auth.getUser(); const { error } = await table().delete().eq("user_id", user.id); if (error) fail(error); },
  });
}

// Original files (PDF, Word, text...) for server mode, in the private "originals" storage bucket.
export function makeServerAssets(supabase, uid) {
  const bucket = () => supabase.storage.from("originals");
  return {
    async upload(blob, options = {}) {
      const id = `${uid}/${crypto.randomUUID()}`;
      const { error } = await bucket().upload(id, blob, { contentType: options.type || blob.type || "application/octet-stream", upsert: false });
      if (error) { const e = new Error(error.message); e.code = /size|large/i.test(error.message) ? "too_large" : "upstream_error"; throw e; }
      return { id, url: `/_blob/${id}`, sizeBytes: blob.size, contentType: options.type || blob.type };
    },
    async delete(id) { const { error } = await bucket().remove([id]); if (error) throw Object.assign(new Error(error.message), { code: "upstream_error" }); return { deleted: true }; },
    async list() { return { assets: [], usage: {} }; },
  };
}
