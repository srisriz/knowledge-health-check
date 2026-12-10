import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

// Handles links from verification and password-reset emails, in both of Supabase's link formats.
export async function GET(request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type");
  const nextParam = url.searchParams.get("next") || "/app";
  const next = nextParam.startsWith("/") && !nextParam.startsWith("//") ? nextParam : "/app";
  const supabase = await createClient();

  let ok = false;
  if (code) ok = !(await supabase.auth.exchangeCodeForSession(code)).error;
  else if (tokenHash && type) ok = !(await supabase.auth.verifyOtp({ type, token_hash: tokenHash })).error;

  const dest = new URL(ok ? (type === "recovery" ? "/reset-password" : next) : "/login?error=link", url.origin);
  return NextResponse.redirect(dest);
}
