"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import StorageChoice from "./StorageChoice";
import { createClient } from "@/lib/supabase/client";
import { makeLocalStore } from "@/lib/stores/local";
import { makeServerStore } from "@/lib/stores/server";

export default function SettingsForm({ userId, email, mode }) {
  const router = useRouter();
  const [target, setTarget] = useState(mode);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [pw, setPw] = useState(""), [pw2, setPw2] = useState(""), [pwMsg, setPwMsg] = useState(null);

  async function moveStorage(e) {
    e.preventDefault(); if (target === mode) return;
    setBusy(true); setMsg(null);
    const supabase = createClient();
    const from = mode === "server" ? makeServerStore(supabase) : makeLocalStore(userId);
    const to = target === "server" ? makeServerStore(supabase) : makeLocalStore(userId);
    try {
      const rows = await from.dumpAll();
      await to.restore(rows);
      const { error } = await supabase.auth.updateUser({ data: { storage_mode: target } });
      if (error) throw error;
      await from.clearAll();
      if (mode === "server") {   // original files only exist on the server; remove them when leaving it
        const ids = rows.filter(r => r.parent === "library" && r.data?.file).map(r => r.data.file);
        if (ids.length) await supabase.storage.from("originals").remove(ids);
      }
      setMsg({ ok: true, text: `Moved ${rows.filter(r => r.parent === "library").length} documents ${target === "server" ? "to the server" : "to this device"}.` });
      router.refresh();
    } catch (err) {
      setMsg({ ok: false, text: "The move didn't finish, so nothing was deleted. Try again." });
    } finally { setBusy(false); }
  }

  async function changePassword(e) {
    e.preventDefault(); setPwMsg(null);
    if (pw.length < 8) return setPwMsg({ ok: false, text: "Use a password of at least 8 characters." });
    if (pw !== pw2) return setPwMsg({ ok: false, text: "The two passwords don't match." });
    const { error } = await createClient().auth.updateUser({ password: pw });
    setPwMsg(error ? { ok: false, text: error.message } : { ok: true, text: "Password changed." });
    if (!error) { setPw(""); setPw2(""); }
  }

  return (
    <main className="settings">
      <h1 style={{ fontSize: 28 }}>Settings</h1>
      <section className="panel" aria-labelledby="st">
        <h2 id="st">Where your documents are kept</h2>
        <form onSubmit={moveStorage} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <StorageChoice value={target} onChange={setTarget} />
          {target !== mode && (
            <p className="warnbox">
              {target === "server"
                ? "Your documents, checks and settings will be copied from this browser to the server, then removed from this browser."
                : "Your documents, checks and settings will be copied from the server to this browser, then removed from the server. Original files stay on the server only, so they will be deleted; the extracted text is kept."}
              {" "}Documents kept on another device are not affected.
            </p>
          )}
          {msg && <p className={msg.ok ? "okbox" : "errbox"}>{msg.text}</p>}
          <div className="actions"><button className="btn primary" type="submit" disabled={busy || target === mode}>{busy ? "Moving…" : "Move my documents"}</button></div>
        </form>
      </section>
      <section className="panel" aria-labelledby="pw">
        <h2 id="pw">Change password</h2>
        <p className="hint">Signed in as {email}.</p>
        <form onSubmit={changePassword} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="field"><label htmlFor="npw">New password</label><input id="npw" type="password" autoComplete="new-password" value={pw} onChange={e => setPw(e.target.value)} /></div>
          <div className="field"><label htmlFor="npw2">Confirm new password</label><input id="npw2" type="password" autoComplete="new-password" value={pw2} onChange={e => setPw2(e.target.value)} /></div>
          {pwMsg && <p className={pwMsg.ok ? "okbox" : "errbox"}>{pwMsg.text}</p>}
          <div className="actions"><button className="btn" type="submit">Change password</button></div>
        </form>
      </section>
      <section className="panel" aria-labelledby="ai">
        <h2 id="ai">About the AI checks</h2>
        <p className="hint">Checks send short passages from your documents to Google Gemini to compare them. They are not stored by this app. Wherever your documents are kept, avoid using confidential documents unless your organisation has approved this service.</p>
      </section>
    </main>
  );
}
