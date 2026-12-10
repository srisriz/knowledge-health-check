import { NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { SUPABASE_URL, SUPABASE_KEY, supabaseConfigured } from "@/lib/supabase/env";

const PROTECTED = ["/app", "/settings", "/api/ai", "/file"];
const AUTH_PAGES = ["/login", "/register"];

export async function middleware(request) {
  if (!supabaseConfigured) return NextResponse.next();   // pages then explain that setup isn't finished
  let response = NextResponse.next({ request });
  const supabase = createServerClient(SUPABASE_URL, SUPABASE_KEY, {
    cookies: {
      getAll() { return request.cookies.getAll(); },
      setAll(list) {
        list.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        list.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });
  let user = null;
  try { ({ data: { user } } = await supabase.auth.getUser()); }
  catch (e) { console.error("auth check failed:", e?.message); }
  const path = request.nextUrl.pathname;

  if (!user && PROTECTED.some(p => path === p || path.startsWith(p + "/"))) {
    if (path.startsWith("/api/")) return NextResponse.json({ code: "not_granted", message: "Sign in again." }, { status: 401 });
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = `?next=${encodeURIComponent(path)}`;
    return NextResponse.redirect(url);
  }
  if (user && AUTH_PAGES.includes(path)) {
    const url = request.nextUrl.clone();
    url.pathname = "/app"; url.search = "";
    return NextResponse.redirect(url);
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|khc-app.js).*)"],
};
