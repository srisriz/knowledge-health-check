"use client";
import { useEffect } from "react";
import { APP_HTML } from "./appMarkup";
import { createClient } from "@/lib/supabase/client";
import { makeLocalStore } from "@/lib/stores/local";
import { makeServerStore, makeServerAssets } from "@/lib/stores/server";
import { aiClient, downloads } from "@/lib/ai-client";

const SCRIPTS = [
  "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js",
  "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js",
  "https://cdn.jsdelivr.net/npm/mammoth@1.6.0/mammoth.browser.min.js",
  "/khc-app.js",
];
const loadScript = src => new Promise(resolve => {
  if (document.querySelector(`script[data-src="${src}"]`)) return resolve();
  const s = Object.assign(document.createElement("script"), { src, async: false });
  s.dataset.src = src;
  s.onload = s.onerror = () => resolve();   // the app explains itself if a reader library failed to load
  document.body.appendChild(s);
});

export default function KnowledgeApp({ userId, mode }) {
  useEffect(() => {
    const supabase = createClient();
    const services = {
      db: mode === "server" ? makeServerStore(supabase) : makeLocalStore(userId),
      assets: mode === "server" ? makeServerAssets(supabase, userId) : null,
      sample: aiClient,
      downloads,
    };
    // The app reaches storage and AI only through this one function.
    window.claude = { use: async name => services[name] ?? null };
    window.__KHC = { mode };
    (async () => { for (const s of SCRIPTS) await loadScript(s); })();
  }, [userId, mode]);

  return <div dangerouslySetInnerHTML={{ __html: APP_HTML }} />;
}
