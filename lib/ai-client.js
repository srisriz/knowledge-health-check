// Browser side of the AI connection. The app calls sample.json(prompt); this sends it to /api/ai,
// which calls Google Gemini with the server's secret key, after checking the user's sign-in and daily allowance.
const toError = (code, message, text) => Object.assign(new Error(message || code), { code, message: message || code, text });

export const aiClient = {
  async json(prompt, opts = {}) {
    let res;
    try {
      res = await fetch("/api/ai", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt }), signal: opts.signal });
    } catch (e) {
      if (e?.name === "AbortError") throw toError("cancelled", "Stopped");
      throw toError("upstream_error", "Could not reach the server");
    }
    let body = {};
    try { body = await res.json(); } catch {}
    if (!res.ok) throw toError(body.code || "upstream_error", body.message, body.text);
    return body.data;
  },
  async limits() { return { maxPromptBytes: 250000 }; },
};

export const downloads = {
  async save({ filename, data }) {
    const blob = data instanceof Blob ? data : new Blob([data], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement("a"), { href: url, download: filename });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    return { status: "saved" };
  },
};
