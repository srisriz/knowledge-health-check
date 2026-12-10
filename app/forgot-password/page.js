"use client";
import { useState } from "react";
import AuthShell from "@/components/AuthShell";
import { createClient } from "@/lib/supabase/client";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  async function submit(e) {
    e.preventDefault(); setBusy(true);
    const supabase = createClient();
    await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${location.origin}/auth/confirm?next=/reset-password` });
    setBusy(false); setSent(true);   // same message either way, so the form doesn't reveal which emails have accounts
  }
  return (
    <AuthShell>
      <section className="auth-card" aria-labelledby="h">
        <h2 id="h">Reset your password</h2>
        {sent ? (
          <p className="okbox">If an account exists for <b>{email}</b>, we've sent a link to reset the password. The link works once and expires after an hour.</p>
        ) : (
          <form onSubmit={submit}>
            <p className="hint">Enter the email you registered with and we'll send you a link to choose a new password.</p>
            <div className="field"><label htmlFor="email">Email</label><input id="email" type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} /></div>
            <button className="btn primary" type="submit" disabled={busy}>{busy ? "Sending…" : "Send reset link"}</button>
          </form>
        )}
        <div className="auth-links"><a href="/login">Back to sign in</a></div>
      </section>
    </AuthShell>
  );
}
