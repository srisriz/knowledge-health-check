import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 60;

const MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash";
const DAILY_LIMIT = Number(process.env.AI_DAILY_LIMIT || 200);
const fail = (code, message, status) => NextResponse.json({ code, message }, { status });

function parseJson(text) {
  try { return JSON.parse(text); } catch {}
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) { try { return JSON.parse(fence[1]); } catch {} }
  const start = text.search(/[[{]/), end = Math.max(text.lastIndexOf("}"), text.lastIndexOf("]"));
  if (start >= 0 && end > start) { try { return JSON.parse(text.slice(start, end + 1)); } catch {} }
  return undefined;
}

export async function POST(request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return fail("not_granted", "Sign in again.", 401);
  if (!process.env.GEMINI_API_KEY) return fail("sampling_disabled", "The AI service isn't set up on this server yet.", 503);

  let prompt;
  try { ({ prompt } = await request.json()); } catch {}
  if (typeof prompt !== "string" || !prompt.trim()) return fail("invalid_request", "Empty request.", 400);
  if (prompt.length > 250000) return fail("prompt_too_large", "The request is too large.", 413);

  const { data: allowed, error: quotaError } = await supabase.rpc("use_ai_quota", { max_calls: DAILY_LIMIT });
  if (quotaError) { console.error("quota", quotaError.message); return fail("upstream_error", "Usage tracking isn't available. Has the database setup been run?", 500); }
  if (!allowed) return fail("rate_limited", "You've used today's AI allowance. It resets tomorrow.", 429);

  let res;
  try {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(MODEL)}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt + "\n\nYour whole reply is parsed by a program: reply with the JSON only." }] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0.2 },
      }),
      signal: AbortSignal.timeout(55000),
    });
  } catch (e) {
    return fail("upstream_error", e?.name === "TimeoutError" ? "The AI service took too long to answer." : "Couldn't reach the AI service.", 502);
  }
  if (res.status === 429) return fail("rate_limited", "The AI service's free allowance is used up for now. Try again later.", 429);
  if (!res.ok) { console.error("gemini", res.status, (await res.text()).slice(0, 500)); return fail("upstream_error", "The AI service returned an error.", 502); }

  const body = await res.json();
  const cand = body.candidates?.[0];
  if (!cand && body.promptFeedback?.blockReason) return fail("refused", "The AI service declined this request.", 422);
  const text = (cand?.content?.parts || []).map(p => p.text || "").join("");
  if (!text.trim()) return fail("empty_completion", "The AI service returned no answer.", 502);
  const data = parseJson(text);
  if (data === undefined) return NextResponse.json({ code: "invalid_json", message: "The AI answer wasn't valid JSON.", text }, { status: 502 });
  return NextResponse.json({ data });
}
