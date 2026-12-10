// Values pasted into Vercel sometimes carry quotes, spaces or line breaks; tidy them before use.
const clean = v => String(v || "").trim().replace(/^[A-Z0-9_]+\s*=\s*/, "").replace(/^["']+|["']+$/g, "").trim();
const rawUrl = clean(process.env.NEXT_PUBLIC_SUPABASE_URL).replace(/\/rest\/v1\/?$/, "").replace(/\/+$/, "");
export const SUPABASE_KEY = clean(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
const validUrl = (() => { try { const u = new URL(rawUrl); return /^https?:$/.test(u.protocol) && !/\s/.test(rawUrl); } catch { return false; } })();
export const SUPABASE_URL = validUrl ? rawUrl : "";
export const supabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_KEY);
