"use client";
import { useState } from "react";
import AuthShell from "@/components/AuthShell";
import ConfigNotice from "@/components/ConfigNotice";
import StorageChoice from "@/components/StorageChoice";
import { createClient } from "@/lib/supabase/client";
import { supabaseConfigured } from "@/lib/supabase/env";

export default function RegisterPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [mode, setMode] = useState("local");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);

  async function submit(e) {
    e.preventDefault(); setError("");
    if (password.length < 8) { setError("Use a password of at least 8 characters."); return; }
    if (password !== confirm) { setError("The two passwords don't match."); return; }
    setBusy(true);
    const supabase = createClient();
    const { error } = await supabase.auth.signUp({
      email: email.trim(), password,
      options: { emailRedirectTo: `${location.origin}/auth/confirm?next=/app`, data: { storage_mode: mode } },
    });
    setBusy(false);
    if (error) {
      const m = String(error.message || "");
      let friendly = "We couldn't create the account.";
      if (/not authori[sz]ed/i.test(m)) friendly = "The email service isn't set up to send to this address yet.";
      else if (/sending.*email|smtp/i.test(m)) friendly = "The account was refused because the verification email couldn't be sent.";
      else if (/rate limit|too many/i.test(m)) friendly = "Too many emails were sent recently. Wait a few minutes and try again.";
      else if (/signups? not allowed|disabled/i.test(m)) friendly = "New sign-ups are switched off for this service.";
      else if (/password/i.test(m)) friendly = m;
      setError(friendly === m ? m : `${friendly} (Details: ${m || "status " + (error.status || "unknown")})`);
      return;
    }
    setSent(true);
  }

  if (sent) return (
    <AuthShell>
      <section className="auth-card" aria-labelledby="h">
        <h2 id="h">Check your email</h2>
        <p className="okbox">We've sent a verification link to <b>{email}</b>. Open it to activate your account, then sign in.</p>
        <p className="hint">No email after a few minutes? Check your spam folder. If you already have an account with this address, sign in or reset your password instead.</p>
        <div className="auth-links"><a href="/login">Back to sign in</a></div>
      </section>
    </AuthShell>
  );

  return (
    <AuthShell>
      <section className="auth-card" aria-labelledby="h">
        <h2 id="h">Create an account</h2>
        {!supabaseConfigured && <ConfigNotice />}
        {error && <p className="errbox">{error}</p>}
        <form onSubmit={submit}>
          <div className="field"><label htmlFor="email">Email</label><input id="email" type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} /></div>
          <div className="field"><label htmlFor="password">Password</label><input id="password" type="password" autoComplete="new-password" required minLength={8} value={password} onChange={e => setPassword(e.target.value)} /><span className="hint">At least 8 characters.</span></div>
          <div className="field"><label htmlFor="confirm">Confirm password</label><input id="confirm" type="password" autoComplete="new-password" required value={confirm} onChange={e => setConfirm(e.target.value)} /></div>
          <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
            <legend style={{ marginBottom: 6 }}>Where should your documents be kept?</legend>
            <StorageChoice value={mode} onChange={setMode} />
            <span className="hint">You can change this later in Settings.</span>
          </fieldset>
          <button className="btn primary" type="submit" disabled={busy || !supabaseConfigured}>{busy ? "Creating your account…" : "Create account"}</button>
        </form>
        <div className="auth-links"><span>Already registered? <a href="/login">Sign in</a></span></div>
      </section>
    </AuthShell>
  );
}
