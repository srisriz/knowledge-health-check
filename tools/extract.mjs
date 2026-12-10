// One-off: pull the markup, styles and script out of the Claude artifact version and adapt them.
import fs from "node:fs";
const src = fs.readFileSync(process.argv[2], "utf8");
const styles = [...src.matchAll(/<style>([\s\S]*?)<\/style>/g)].map(m => m[1]);
const appCss = styles.at(-1);                                   // the app's own stylesheet (the first is the viewer skeleton)
const markup = src.slice(src.indexOf('<div class="wrap">'), src.indexOf('<div class="toast" id="toast" hidden></div>') + '<div class="toast" id="toast" hidden></div>'.length);
const script = src.slice(src.lastIndexOf("<script>") + 8, src.lastIndexOf("</script>"));
const rep = (s, a, b, all) => { if (!s.includes(a)) throw new Error("missing: " + a.slice(0, 60)); return all ? s.split(a).join(b) : s.replace(a, b); };
let m = markup;
m = rep(m, `<p class="blocked" id="blocked" hidden>The document library can't be reached in this view. Open this page in Claude while signed in to use it.</p>`, `<p class="blocked" id="blocked" hidden>Your document library could not be opened. Reload the page or sign in again.</p>`);
m = rep(m, `<p class="hint">Documents are saved with this page, so they are here next time you open it. Anyone you share the page with can see them.</p>`, `<p class="hint" id="storageNote"></p>`);
let j = script;
j = rep(j, `const ORIGINAL_TYPES = {pdf:"application/pdf", txt:"text/plain", md:"text/markdown", markdown:"text/markdown", csv:"text/csv"};`, `const ORIGINAL_TYPES = {pdf:"application/pdf", txt:"text/plain", md:"text/markdown", markdown:"text/markdown", csv:"text/csv", docx:"application/vnd.openxmlformats-officedocument.wordprocessingml.document", html:"text/html", htm:"text/html"};`);
j = rep(j, `"Claude is not available in this view, so only the duplicate and date checks ran."`, `"The AI service is not available right now, so only the duplicate and date checks ran."`);
j = rep(j, `not_granted:"Claude access was not allowed, so only the duplicate and date checks ran."`, `not_granted:"Your session has expired, so only the duplicate and date checks ran. Sign in again and rerun the check."`);
j = rep(j, `rate_limited:"Claude usage limit reached. The report shows what was completed; try again later."`, `rate_limited:"Today's AI allowance is used up. The report shows what was completed; try again tomorrow."`);
j = rep(j, `"Claude is not available in this view, so only the local checks ran."`, `"The AI service is not available right now, so only the local checks ran."`);
j = rep(j, `"The conflict check could not run because Claude is not available in this view. Review the document before approving it."`, `"The conflict check could not run because the AI service is not available. Review the document before approving it."`);
j = rep(j, `"Claude access was not allowed, so the conflict check could not run. Review the document before approving it."`, `"Your session has expired, so the conflict check could not run. Sign in again, then check again."`);
j = rep(j, `"The Claude usage limit was reached, so the conflict check did not finish. Check again later or review it by hand."`, `"Today's AI allowance is used up, so the conflict check did not finish. Check again tomorrow or review it by hand."`);
j = rep(j, `"Not checked: Claude was unavailable."`, `"Not checked: the AI service was unavailable."`);
j = rep(j, `sample ? "Each run asks Claude to compare passages. The first run asks you to allow it, and it uses your own Claude usage." : "Claude is not available in this view. Duplicate and date checks still run."`, `sample ? "Each run sends short passages to the AI service (Google Gemini) for comparison. Nothing is stored there by this app." : "The AI service is not available. Duplicate and date checks still run."`);
j = rep(j, `$("#asOf").value = todayISO();`, `$("#asOf").value = todayISO();\n{ const n = document.getElementById("storageNote"); if (n) n.textContent = window.__KHC?.mode === "server" ? "Your documents are stored on the server, private to your account, so you can reach them from any device." : "Your documents stay in this browser on this device. Short passages are sent to the AI service only while a check runs."; }`);
fs.mkdirSync("app", {recursive:true}); fs.mkdirSync("public", {recursive:true}); fs.mkdirSync("components", {recursive:true});
fs.writeFileSync("app/khc.css", appCss.trim() + "\n");
fs.writeFileSync("components/appMarkup.js", "// Generated from the original single-page app by tools/extract.mjs\nexport const APP_HTML = " + JSON.stringify(m) + ";\n");
fs.writeFileSync("public/khc-app.js", "/* Knowledge Health Check app logic. It talks to storage and AI only through window.claude.use(), provided by components/KnowledgeApp.js */\n(function(){\nif (window.__khcLoaded) return; window.__khcLoaded = true;\n" + j.trim() + "\n})();\n");
console.log("css", appCss.length, "markup", m.length, "script", j.length);
