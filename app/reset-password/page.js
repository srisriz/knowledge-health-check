"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import AuthShell from "@/components/AuthShell";
import { createClient } from "@/lib/supabase/client";

export default function ResetPasswordPage() {
  const router = useRouter();
  const [ready, setReady] = useState(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { createClient().auth.getUser().then(({ data }) => setReady(Boolean(data.user))); }, []);

  async function submit(e) {
    e.preventDefault(); setError("");
    if (password.length < 8) { setError("Use a password of at least 8 characters."); return; }
    if (password !== confirm) { setError("The two passwords don't match."); return; }
    setBusy(true);
    const supabase = createClient();
    const { error } = await supabase.auth.updateUser({ password });
    if (error) { setBusy(false); setError(error.message || "We couldn't change the password. Ask for a new reset link."); return; }
    await supabase.auth.signOut();
    router.replace("/login?msg=reset");
  }
  return (
    <AuthShell>
      <section className="auth-card" aria-labelledby="h">
        <h2 id="h">Choose a new password</h2>
        {ready === false ? (
          <><p className="errbox">This reset link has expired or was already used.</p><div className="auth-links"><a href="/forgot-password">Ask for a new link</a></div></>
        ) : (
          <form onSubmit={submit}>
            {error && <p className="errbox">{error}</p>}
            <div className="field"><label htmlFor="password">New password</label><input id="password" type="password" autoComplete="new-password" required minLength={8} value={password} onChange={e => setPassword(e.target.value)} /></div>
            <div className="field"><label htmlFor="confirm">Confirm new password</label><input id="confirm" type="password" autoComplete="new-password" required value={confirm} onChange={e => setConfirm(e.target.value)} /></div>
            <button className="btn primary" type="submit" disabled={busy || ready === null}>{busy ? "Saving…" : "Save new password"}</button>
          </form>
        )}
      </section>
    </AuthShell>
  );
}
