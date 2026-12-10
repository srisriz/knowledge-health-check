"use client";
import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import AuthShell from "@/components/AuthShell";
import ConfigNotice from "@/components/ConfigNotice";
import { createClient } from "@/lib/supabase/client";
import { supabaseConfigured } from "@/lib/supabase/env";

const MESSAGES = {
  link: "That link has expired or was already used. Sign in, or ask for a new link.",
  verified: "Your email is verified. Sign in to continue.",
  reset: "Your password has been changed. Sign in with your new password.",
};

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [notice, setNotice] = useState(MESSAGES[params.get("msg")] || (params.get("error") ? MESSAGES.link : ""));
  const next = (params.get("next") || "/app").startsWith("/") ? params.get("next") || "/app" : "/app";

  async function submit(e) {
    e.preventDefault(); setBusy(true); setError(""); setUnconfirmed(false); setNotice("");
    const supabase = createClient();
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (error) {
      if (/confirm/i.test(error.message)) { setUnconfirmed(true); setError("Verify your email first. Check your inbox for the link we sent."); }
      else setError("The email or password is wrong.");
      return;
    }
    router.replace(next); router.refresh();
  }
  async function resend() {
    const supabase = createClient();
    const { error } = await supabase.auth.resend({ type: "signup", email: email.trim(), options: { emailRedirectTo: `${location.origin}/auth/confirm?next=/app` } });
    setNotice(error ? "We couldn't send another email just now. Try again in a minute." : "We've sent a new verification link. Check your inbox.");
  }

  return (
    <section className="auth-card" aria-labelledby="h">
      <h2 id="h">Sign in</h2>
      {!supabaseConfigured && <ConfigNotice />}
      {notice && <p className="okbox">{notice}</p>}
      {error && <p className="errbox">{error} {unconfirmed && <button className="btn link" type="button" onClick={resend}>Send the link again</button>}</p>}
      <form onSubmit={submit}>
        <div className="field"><label htmlFor="email">Email</label><input id="email" type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} /></div>
        <div className="field"><label htmlFor="password">Password</label><input id="password" type="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} /></div>
        <button className="btn primary" type="submit" disabled={busy || !supabaseConfigured}>{busy ? "Signing in…" : "Sign in"}</button>
      </form>
      <div className="auth-links"><a href="/register">Create an account</a><a href="/forgot-password">Forgot your password?</a></div>
    </section>
  );
}

export default function LoginPage() {
  return <AuthShell><Suspense><LoginForm /></Suspense></AuthShell>;
}
