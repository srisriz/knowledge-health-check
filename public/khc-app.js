/* Knowledge Health Check app logic. It talks to storage and AI only through window.claude.use(), provided by components/KnowledgeApp.js */
(function(){
if (window.__khcLoaded) return; window.__khcLoaded = true;
"use strict";
/* ---------- helpers ---------- */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const fmtDate = iso => { if (!iso) return "undated"; const [y,m,d] = iso.slice(0,10).split("-").map(Number); return `${d} ${MONTHS[m-1].slice(0,3)} ${y}`; };
const todayISO = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset()*6e4).toISOString().slice(0,10); };
const monthsBetween = (a, b) => Math.floor((Date.parse(b) - Date.parse(a)) / (864e5 * 30.44));
const norm = s => String(s||"").toLowerCase().replace(/[^a-z0-9£%]+/g," ").trim();
const wordCount = t => (String(t).match(/\S+/g)||[]).length;
let toastTimer;
function toast(msg){ const t=$("#toast"); t.textContent=msg; t.hidden=false; clearTimeout(toastTimer); toastTimer=setTimeout(()=>t.hidden=true,4500); }
const use = name => (window.claude?.use ? window.claude.use(name).catch(()=>null) : Promise.resolve(null));

/* ---------- state ---------- */
const PART = 60000;               // characters per stored text part (keeps each record well under the store's 256 KiB limit)
const state = { db:null, assets:null, library:[], reports:[], view:"library", report:null, reportId:null, tab:"fixes", running:false, draft:null, filter:"", openText:new Set(), armed:null };
const textCache = new Map();
let ctl = null;

/* ---------- date detection ---------- */
function detectDate(text, filename, asOf, fileDate){
  const hay = (filename + "\n" + text.slice(0, 2500));
  const found = [];
  const mIdx = name => MONTHS.findIndex(m => m.slice(0,3).toLowerCase() === name.slice(0,3).toLowerCase());
  const push = (y,m,d) => { y=+y; if (y<1990||y>2100||m<0||m>11) return; const iso = `${y}-${String(m+1).padStart(2,"0")}-${String(d||1).padStart(2,"0")}`; if (!isNaN(Date.parse(iso)) && iso <= asOf) found.push(iso); };
  const mn = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
  for (const m of hay.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${mn}\\s+(\\d{4})\\b`,"gi"))) push(m[3], mIdx(m[2]), +m[1]);
  for (const m of hay.matchAll(new RegExp(`\\b${mn}[\\s_-]*(\\d{4})\\b`,"gi"))) push(m[2], mIdx(m[1]), 1);
  for (const m of hay.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) push(m[1], +m[2]-1, +m[3]);
  for (const m of hay.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g)) push(m[3], +m[2]-1, +m[1]);
  if (found.length) return {date: found.sort().at(-1), dateSource:"found in the document"};
  const y = (filename.match(/(?:^|\D)(20\d{2})(?:\D|$)/)||[])[1];
  if (y && `${y}-01-01` <= asOf) return {date:`${y}-01-01`, dateSource:"taken from the file name"};
  if (fileDate) return {date:fileDate, dateSource:"the file's last-modified date"};
  return {date:"", dateSource:""};
}

/* ---------- text extraction ---------- */
async function extractText(file){
  const ext = (file.name.split(".").pop()||"").toLowerCase();
  if (ext === "pdf"){
    if (!window.pdfjsLib) throw new Error("The PDF reader did not load. Reload the page and try again.");
    try { pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js"; } catch {}
    const pdf = await pdfjsLib.getDocument({data:new Uint8Array(await file.arrayBuffer()), isEvalSupported:false, disableFontFace:true, useSystemFonts:true}).promise;
    const pages = [];
    for (let p = 1; p <= pdf.numPages; p++){
      const tc = await (await pdf.getPage(p)).getTextContent();
      pages.push(tc.items.map(i => (i.str||"") + (i.hasEOL ? "\n" : " ")).join(""));
    }
    return pages.join("\n\n");
  }
  if (ext === "docx"){
    if (!window.mammoth) throw new Error("The Word reader did not load. Reload the page and try again.");
    return (await mammoth.extractRawText({arrayBuffer: await file.arrayBuffer()})).value;
  }
  if (ext === "html" || ext === "htm"){
    const doc = new DOMParser().parseFromString(await file.text(), "text/html");
    doc.querySelectorAll("script,style").forEach(n=>n.remove());
    return doc.body?.innerText || doc.body?.textContent || "";
  }
  if (["txt","md","markdown","csv"].includes(ext)) return await file.text();
  throw new Error("This file type is not supported. Use PDF, Word (.docx), text, Markdown, CSV or HTML.");
}
const ORIGINAL_TYPES = {pdf:"application/pdf", txt:"text/plain", md:"text/markdown", markdown:"text/markdown", csv:"text/csv", docx:"application/vnd.openxmlformats-officedocument.wordprocessingml.document", html:"text/html", htm:"text/html"};

/* ---------- library storage ---------- */
async function getText(id){
  if (textCache.has(id)) return textCache.get(id);
  const snap = await state.db.collection(`library/${id}/text`).get();
  const text = snap.docs.slice().sort((a,b)=>a.id.localeCompare(b.id)).map(d => d.data()?.t || "").join("");
  textCache.set(id, text);
  return text;
}
async function saveDocument(d){
  const ref = d.id ? state.db.doc(`library/${d.id}`) : state.db.collection("library").doc();
  const parts = Math.max(1, Math.ceil(d.text.length / PART));
  for (let i = 0; i < parts; i++){
    await state.db.doc(`library/${ref.id}/text/p${String(i).padStart(3,"0")}`).set({t: d.text.slice(i*PART, (i+1)*PART)});
  }
  let file = "";
  if (d.file && state.assets){
    const ext = (d.file.name.split(".").pop()||"").toLowerCase();
    if (ORIGINAL_TYPES[ext]){
      try { file = (await state.assets.upload(d.file, {type: ORIGINAL_TYPES[ext]})).id; } catch(e){ /* the text is what the check uses; keep going without the original */ }
    }
  }
  await ref.set({title:d.title, kind:d.kind, category:d.category||"", date:d.date||"", dateSource:d.dateSource||"", words:d.words, parts, file, fileName:d.fileName||"", addedAt:new Date().toISOString(), status:d.status||"active"});
  textCache.set(ref.id, d.text);
  return ref.id;
}
async function removeDocument(doc){
  const parts = await state.db.collection(`library/${doc.id}/text`).get();
  for (const p of parts.docs) await state.db.doc(`library/${doc.id}/text/${p.id}`).delete();
  await state.db.doc(`library/${doc.id}`).delete();
  if (doc.file && state.assets){ try { await state.assets.delete(doc.file); } catch {} }
  textCache.delete(doc.id);
}

/* ---------- conflict check on intake ---------- */
const isActive = d => !d.status || d.status === "active";
const checking = new Set();
async function conflictCheck(nd){
  const others = state.library.filter(d => isActive(d) && d.id !== nd.id);
  if (!others.length) return {status:"active", conflicts:[], compared:[], note:"Nothing to compare with yet: this is the first approved document."};
  const sample = await use("sample");
  if (!sample) return {status:"review", conflicts:[], compared:[], note:"The conflict check could not run because the AI service is not available. Review the document before approving it."};
  const docs = [{id:"N", libId:nd.id, title:nd.title, date:nd.date, text:nd.text}];
  for (const [i, d] of others.entries()){ const t = await getText(d.id); if (wordCount(t) >= 5) docs.push({id:`E${i+1}`, libId:d.id, title:d.title, date:d.date, text:t}); }
  const idx = buildIndex(docs);
  const nv = idx.docVecs.get("N");
  const similar = docs.slice(1).map(d => ({d, s:cos(nv, idx.docVecs.get(d.id))})).filter(x => x.s >= 0.08).sort((a,b)=>b.s-a.s).slice(0,5).map(x => x.d);
  const compared = similar.map(x => x.title);
  if (!similar.length) return {status:"active", conflicts:[], compared, note:"No similar documents in the library, so there was nothing to conflict with."};
  const ids = new Set(similar.map(x => x.id));
  const mine = idx.chunks.filter(c => c.doc === "N"), theirs = idx.chunks.filter(c => ids.has(c.doc));
  const list = [];
  for (const a of mine) for (const b of theirs){ const s = cos(a.vec, b.vec); if (s < 0.12 || norm(a.text) === norm(b.text)) continue; list.push({a, b, s, score:s*(/\d/.test(a.text) && /\d/.test(b.text) ? 1.35 : 1)}); }
  list.sort((x,y)=>y.score-x.score);
  const per = new Map(), pairs = [];
  for (const p of list){ const n = per.get(p.b.doc)||0; if (n >= 8) continue; per.set(p.b.doc, n+1); pairs.push({...p, n:pairs.length+1}); if (pairs.length >= 24) break; }
  if (!pairs.length) return {status:"active", conflicts:[], compared, note:"Similar documents found, but no passages cover the same points."};
  const docMap = new Map(docs.map(d => [d.id, d]));
  const batches = []; for (let i = 0; i < pairs.length; i += 6) batches.push(pairs.slice(i, i+6));
  const signal = new AbortController().signal;
  let failed = 0, conflicts = [];
  try {
    const res = await pool(batches, 2, async b => ({b, r: await ask(sample, contraPrompt(b, docMap), signal)}));
    res.forEach(({b, r}) => {
      if (r?.__error || !Array.isArray(r?.findings)){ failed++; return; }
      r.findings.forEach(f => { const p = b.find(x => x.n === Number(f.pair)); if (!p || !f.claimA || !f.claimB) return; const ex = docMap.get(p.b.doc);
        conflicts.push({topic:String(f.topic||"Conflicting statements").slice(0,80), severity:sev(f.severity), newQuote:String(f.claimA).slice(0,400), existingQuote:String(f.claimB).slice(0,400),
          existingId:ex.libId, existingTitle:ex.title, existingDate:ex.date||"", why:String(f.why||"").slice(0,400),
          keep: f.keep === "A" ? "new" : f.keep === "B" ? "existing" : "unclear", keepReason:String(f.keepReason||"").slice(0,400),
          verified: verified(f.claimA, p.a.text) && verified(f.claimB, p.b.text)}); });
    });
  } catch(e){
    if (!(e instanceof Halt)) throw e;
    return {status:"review", conflicts:[], compared, note: e.code === "not_granted" ? "Your session has expired, so the conflict check could not run. Sign in again, then check again." : e.code === "rate_limited" ? "Today's AI allowance is used up, so the conflict check did not finish. Check again tomorrow or review it by hand." : "The conflict check could not finish. Check again or review it by hand."};
  }
  const seen = new Set();
  conflicts = conflicts.filter(c => { const k = norm(c.newQuote).slice(0,50) + "|" + norm(c.existingQuote).slice(0,50); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 20);
  const nDocs = new Set(conflicts.map(c => c.existingId)).size;
  if (conflicts.length) return {status:"review", conflicts, compared, note:`It conflicts with ${nDocs} document${nDocs===1?"":"s"} already in the library. Decide which version is right before it joins the library.`};
  if (failed) return {status:"review", conflicts:[], compared, note:`Part of the conflict check failed (${failed} of ${batches.length} batches). Check again or review it by hand.`};
  return {status:"active", conflicts:[], compared, note:`Compared with ${compared.length} similar document${compared.length===1?"":"s"}; no conflicts found.`};
}
async function runConflictCheck(id, meta, force){
  if (!state.db || (checking.has(id) && !force)) return;
  checking.add(id); renderLibrary();
  const m = meta || state.library.find(d => d.id === id) || {};
  const title = m.title || "Untitled";
  try {
    const text = await getText(id);
    const res = await conflictCheck({id, title, date:m.date||"", text});
    await state.db.doc(`library/${id}`).update({status:res.status, conflicts:res.conflicts, compared:res.compared, checkNote:res.note, checkedAt:new Date().toISOString()});
    toast(res.status === "active" ? `"${title}" is in the library. ${res.note}` : res.conflicts.length ? `"${title}" is parked for review: ${res.conflicts.length} conflict${res.conflicts.length===1?"":"s"} found.` : `"${title}" is parked for review. ${res.note}`);
  } catch(err){
    console.error(err);
    try { await state.db.doc(`library/${id}`).update({status:"review", conflicts:[], checkNote:"The conflict check failed. Check again or review the document by hand.", checkedAt:new Date().toISOString()}); } catch {}
    toast(`"${title}" is parked for review because the conflict check failed.`);
  } finally { checking.delete(id); renderLibrary(); }
}
function renderReview(){
  const el = $("#reviewQ"); if (!el) return;
  const queue = state.library.filter(d => !isActive(d));
  const rc = $("#revCount"); rc.hidden = !queue.length; rc.textContent = `${queue.length} to review`;
  if (!queue.length){ el.innerHTML = ""; el.hidden = true; return; }
  el.hidden = false;
  el.innerHTML = `<div class="label">Needs review · ${queue.length}</div>` + queue.map(d => {
    const busy = checking.has(d.id);
    const stuck = d.status === "checking" && !busy;
    const cs = Array.isArray(d.conflicts) ? d.conflicts : [];
    const older = [...new Set(cs.map(c => c.existingId))].filter(oid => state.library.some(x => x.id === oid && isActive(x)));
    const head = busy ? chip("plain", "Checking…") : stuck ? chip("major", "Check didn't finish") : chip("major", "Parked for review");
    const note = busy ? "Comparing it with similar documents in the library. You can keep working while this runs." : stuck ? "The conflict check stopped before it finished, for example because the page was closed. Check again or review it by hand." : (d.checkNote || "");
    const armedR = state.armed === "replace:" + d.id, armedX = state.armed === "reject:" + d.id;
    return `<article class="rv">
      <div class="hd">${head}<h3>${esc(d.title)}</h3></div>
      <p class="why">${esc(note)}</p>
      ${cs.map(c => `<div class="card ${c.severity}">
        <div class="hd">${chip(c.severity)}<strong>${esc(c.topic)}</strong></div>
        <div class="vs">
          <div class="side${c.keep==="new"?" keep":""}"><span class="src"><span class="id">New</span><span>${esc(d.title)}</span><span>· ${esc(fmtDate(d.date))}</span></span><blockquote>“${esc(c.newQuote)}”</blockquote></div>
          <div class="side${c.keep==="existing"?" keep":""}"><span class="src"><span class="id">In library</span><span>${esc(c.existingTitle)}</span><span>· ${esc(fmtDate(c.existingDate))}</span></span><blockquote>“${esc(c.existingQuote)}”</blockquote></div>
        </div>
        <p class="why">${esc(c.why)}</p>
        ${c.keepReason ? `<p class="keepline"><strong>${c.keep==="new" ? "Likely correct: the new document." : c.keep==="existing" ? "Likely correct: the library version." : "Needs a decision."}</strong> ${esc(c.keepReason)}</p>` : ""}
        ${c.verified===false ? `<p class="warn">A quote could not be matched word for word in the source. Check the original before deciding.</p>` : ""}
      </div>`).join("")}
      ${busy ? "" : `<div class="actions">
        <button class="btn small primary" type="button" data-approve="${esc(d.id)}">Approve into library</button>
        ${older.length ? `<button class="btn small${armedR ? " danger armed" : ""}" type="button" data-approve-replace="${esc(d.id)}">${armedR ? `Confirm: remove ${older.length} older document${older.length===1?"":"s"}` : `Approve and remove the older document${older.length===1?"":"s"}`}</button>` : ""}
        <button class="btn small" type="button" data-recheck="${esc(d.id)}">Check again</button>
        <button class="btn small danger${armedX ? " armed" : ""}" type="button" data-reject="${esc(d.id)}">${armedX ? "Confirm reject" : "Reject"}</button>
        <button class="btn small" type="button" data-view-text="${esc(d.id)}" aria-expanded="${state.openText.has(d.id)}">${state.openText.has(d.id) ? "Hide text" : "View text"}</button>
      </div>`}
      ${state.openText.has(d.id) ? `<pre class="preview" style="max-height:220px">${textCache.has(d.id) ? esc(textCache.get(d.id).slice(0,6000)) : "Loading…"}</pre>` : ""}
    </article>`; }).join("");
}

/* ---------- intake (one document at a time) ---------- */
function startDraft(d){
  state.draft = d;
  $("#pick").hidden = true; $("#reading").hidden = true; $("#intake").hidden = false;
  $("#inTitle").value = d.title || ""; $("#inDate").value = d.date || ""; $("#inCat").value = "";
  $("#pasteField").hidden = !d.pasted; $("#inPreviewWrap").hidden = !!d.pasted;
  $("#inDateNote").textContent = d.pasted ? "Set the date the document was issued or last reviewed." : d.date ? `Date ${d.dateSource}. Change it if it's wrong.` : "No date found. Add the date it was issued or last reviewed.";
  if (!d.pasted){
    $("#inMeta").textContent = `${d.kind} · ${d.words.toLocaleString()} words`;
    $("#inPreview").textContent = d.text.slice(0, 1200) + (d.text.length > 1200 ? "\n…" : "");
  }
  updateDraftWarn();
  $("#inTitle").focus();
}
function updateDraftWarn(){
  const d = state.draft; if (!d) return;
  const msgs = [];
  if (!d.pasted && d.words < 20) msgs.push("Almost no text was found. A scanned PDF needs OCR before it can be checked.");
  const t = norm($("#inTitle").value);
  if (t && state.library.some(x => norm(x.title) === t)) msgs.push("A document with this title is already in the library. Add it anyway only if it is a different version.");
  $("#inWarn").hidden = !msgs.length; $("#inWarn").textContent = msgs.join(" ");
}
function resetIntake(){
  state.draft = null; $("#intake").reset(); $("#intake").hidden = true; $("#reading").hidden = true; $("#pick").hidden = false;
  $("#addTitle").textContent = state.library.length ? "Add another document" : "Add a document";
}
async function pickFile(file){
  if (!file) return;
  if (!state.db){ toast("The library is not available in this view."); return; }
  $("#pick").hidden = true; $("#reading").hidden = false;
  try {
    const text = (await extractText(file)).replace(/\u0000/g,"").trim();
    const fileDate = file.lastModified ? new Date(file.lastModified).toISOString().slice(0,10) : "";
    startDraft({file, fileName:file.name, kind:(file.name.split(".").pop()||"").toUpperCase(),
      title:file.name.replace(/\.[^.]+$/,"").replace(/[_]+/g," ").replace(/\s+/g," ").trim(),
      text, words:wordCount(text), ...detectDate(text, file.name, todayISO(), fileDate)});
  } catch(e){ resetIntake(); toast(e.message || "Could not read this file."); }
}
async function submitDraft(e){
  e.preventDefault();
  const d = state.draft; if (!d) return;
  const title = $("#inTitle").value.trim();
  if (!title){ toast("Give the document a title."); $("#inTitle").focus(); return; }
  if (d.pasted){ d.text = $("#inText").value.trim(); d.words = wordCount(d.text); }
  if (d.words < 5){ toast(d.pasted ? "Paste the document's text first." : "This file has no readable text, so it can't be checked."); return; }
  const btn = $("#addBtn"); btn.disabled = true; btn.textContent = "Adding…";
  try {
    const date = $("#inDate").value;
    const id = state.db.collection("library").doc().id;
    checking.add(id);
    try { await saveDocument({...d, id, title, date, dateSource: date === d.date ? d.dateSource : "entered by hand", category:$("#inCat").value, status:"checking"}); }
    catch(err){ checking.delete(id); throw err; }
    toast(`Saved "${title}". Checking it against similar documents…`);
    resetIntake();
    runConflictCheck(id, {title, date}, true);
  } catch(err){
    toast(err?.code === "quota_exceeded" ? "The library is full. Remove documents you no longer need, then try again." : "Could not save the document. Try again.");
  } finally { btn.disabled = false; btn.textContent = "Add to library"; }
}

/* ---------- indexing (TF-IDF) ---------- */
const STOP = new Set(("a an and are as at be been by can do does for from had has have how i if in into is it its may more must no not of on or our per should so such than that the their them then there these they this those to up us was we were what when where which who will with within you your all any each also only other out over same some").split(" "));
const tokenize = t => (String(t).toLowerCase().match(/[a-z0-9£%]+/g)||[]).filter(w => (w.length>1 || /\d/.test(w)) && !STOP.has(w));
function chunkDoc(doc){
  const lines = doc.text.replace(/\r/g,"").split(/\n+/).map(s=>s.trim()).filter(Boolean);
  const out = []; let buf = [], words = 0;
  const flush = () => { if (buf.length){ out.push(buf.join("\n")); buf = []; words = 0; } };
  for (const l of lines){
    const w = l.split(/\s+/).length;
    if (words + w > 60 && words >= 20) flush();
    if (w > 220){ flush(); const parts = l.split(/(?<=[.!?])\s+/); let s=[],c=0; for (const p of parts){ const pw=p.split(/\s+/).length; if (c+pw>60 && c>=20){ out.push(s.join(" ")); s=[];c=0;} s.push(p); c+=pw;} if (s.length) out.push(s.join(" ")); continue; }
    buf.push(l); words += w;
  }
  flush();
  return out.map((text,i) => ({id:`${doc.id}.${i+1}`, doc:doc.id, text}));
}
function buildIndex(docs){
  const chunks = docs.flatMap(chunkDoc).slice(0, 2500);
  const df = new Map();
  const toks = chunks.map(c => tokenize(c.text));
  toks.forEach(ts => new Set(ts).forEach(t => df.set(t, (df.get(t)||0)+1)));
  const N = chunks.length;
  const idf = t => Math.log((N+1)/((df.get(t)||0)+1)) + 1;
  const vec = ts => { const tf = new Map(); ts.forEach(t => tf.set(t,(tf.get(t)||0)+1)); let n=0; const v=new Map(); tf.forEach((c,t)=>{ const w=(1+Math.log(c))*idf(t); v.set(t,w); n+=w*w; }); n=Math.sqrt(n)||1; v.forEach((w,t)=>v.set(t,w/n)); return v; };
  chunks.forEach((c,i) => c.vec = vec(toks[i]));
  const docVecs = new Map(docs.map(d => [d.id, vec(tokenize(d.text))]));
  return {chunks, vec:t=>vec(tokenize(t)), docVecs};
}
function cos(a,b){ if (a.size > b.size) [a,b]=[b,a]; let s=0; a.forEach((w,t)=>{ const x=b.get(t); if (x) s+=w*x; }); return s; }

/* ---------- local checks ---------- */
function findDuplicates(idx, docs){
  const out = []; const byDoc = new Map();
  idx.chunks.forEach(c => { if (!byDoc.has(c.doc)) byDoc.set(c.doc, []); byDoc.get(c.doc).push(c); });
  const ids = [...byDoc.keys()];
  for (let i=0;i<ids.length;i++) for (let j=i+1;j<ids.length;j++){
    let [x,y] = [byDoc.get(ids[i]), byDoc.get(ids[j])];
    if (x.length > y.length) [x,y] = [y,x];
    const matched = x.filter(c => Math.max(...y.map(d => cos(c.vec,d.vec))) >= 0.6).length;
    const overlap = matched / x.length;
    const docSim = cos(idx.docVecs.get(ids[i]), idx.docVecs.get(ids[j]));
    if (overlap >= 0.5 || docSim >= 0.75){
      const A = docs.find(d=>d.id===ids[i]), B = docs.find(d=>d.id===ids[j]);
      const newer = (A.date||"") >= (B.date||"") ? A : B, older = newer === A ? B : A;
      out.push({a:A.id, b:B.id, overlap:Math.round(Math.max(overlap, docSim)*100), keep:newer.id, retire:older.id, severity: Math.max(overlap,docSim) >= 0.8 ? "major" : "minor"});
    }
  }
  return out;
}
function ageFindings(docs, asOf, months){
  return docs.flatMap(d => {
    if (!d.date) return [{doc:d.id, source:"age", quote:"", severity:"minor", issue:"This document has no date, so nobody can tell whether it is current.", fix:"Add the date it was issued or last reviewed in the library."}];
    const age = monthsBetween(d.date, asOf);
    if (age <= months) return [];
    return [{doc:d.id, source:"age", quote:"", severity: age > 2*months ? "major" : "minor",
      issue:`Last dated ${fmtDate(d.date)}, ${age} months ago, which is beyond the ${months}-month review period.`,
      fix:"Confirm it is still accurate and record a new review date, or replace it with the current version."}];
  });
}
function candidatePairs(idx, max=48){
  const list = []; const C = idx.chunks;
  for (let i=0;i<C.length;i++) for (let j=i+1;j<C.length;j++){
    const a=C[i], b=C[j]; if (a.doc===b.doc) continue;
    const s = cos(a.vec,b.vec); if (s < 0.12) continue;
    if (norm(a.text) === norm(b.text)) continue;
    const num = /\d/.test(a.text) && /\d/.test(b.text);
    list.push({a,b,s,score:s*(num?1.35:1)});
  }
  list.sort((x,y)=>y.score-x.score);
  const perPair = new Map(), out = [];
  for (const p of list){ const k=[p.a.doc,p.b.doc].sort().join("|"); const n=perPair.get(k)||0; if (n>=6) continue; perPair.set(k,n+1); out.push(p); if (out.length>=max) break; }
  return out;
}
function retrieve(idx, q, k=3){
  const v = idx.vec(q);
  return idx.chunks.map(c => ({c, s:cos(v,c.vec)})).sort((a,b)=>b.s-a.s).slice(0,k);
}

/* ---------- Claude checks ---------- */
const docLine = d => `"${d.title}" (${d.date ? "dated " + d.date : "undated"})`;
const clip = (t,n) => t.length > n ? t.slice(0,n) + " […]" : t;
function contraPrompt(batch, docMap){
  return `You are auditing a company's knowledge base before it is used to ground AI answers. Find factual contradictions.

Below are numbered pairs of passages from different documents. For each pair, decide whether the passages state facts that cannot both be true for the same situation: different numbers, deadlines, prices, rules, eligibility, contact details or procedures.
Do not report: differences in wording; one passage mentioning something the other leaves out; passages that clearly describe different products, services or situations.

For every contradiction return an object with:
- "pair": the pair number
- "topic": 2 to 5 words naming the subject, e.g. "Invoice payment terms"
- "claimA" and "claimB": an exact quote of 25 words or fewer from passage A and from passage B
- "severity": "critical" for money, legal, safety or compliance facts people act on; "major" for operational rules and figures; "minor" for small procedural or contact details
- "why": one plain sentence explaining the conflict
- "keep": "A", "B" or "unclear", whichever passage is more likely correct, judged only from the titles, dates and versions shown
- "keepReason": one plain sentence

Reply with only JSON in this shape: {"findings":[{"pair":1,"topic":"...","claimA":"...","claimB":"...","severity":"major","why":"...","keep":"A","keepReason":"..."}]}
Reply {"findings":[]} if no pair conflicts.

` + batch.map(p => `PAIR ${p.n}
A: ${docLine(docMap.get(p.a.doc))}
<<<
${clip(p.a.text,1500)}
>>>
B: ${docLine(docMap.get(p.b.doc))}
<<<
${clip(p.b.text,1500)}
>>>`).join("\n\n");
}
function stalePrompt(batch, asOf){
  return `You are auditing a company's knowledge base before it is used to ground AI answers. Today is ${asOf}.
Find statements in each document below that are likely out of date:
- deadlines, effective dates or review dates that have already passed
- references to versions, products, systems, prices or rules that the text itself marks as temporary or replaced
- statements made untrue by well-known public changes, such as changes in law or regulation, before today
Only report what the quoted text supports. Do not report a document just for being old; document age is checked separately.

For each finding return "doc" (the document id, e.g. "D3"), "quote" (exact, 25 words or fewer), "issue" (one plain sentence), "severity" ("critical" if people could act wrongly on money, law, safety or compliance; "major" for operational facts; "minor" otherwise) and "fix" (one plain sentence saying what to change).
Reply with only JSON: {"findings":[...]}, or {"findings":[]} if nothing is out of date.

` + batch.map(d => `DOCUMENT ${d.id}: ${docLine(d)}
<<<
${clip(d.text, 7000)}
>>>`).join("\n\n");
}
function gapPrompt(items, docMap){
  return `You are checking whether a company's knowledge base answers the questions its people ask. For each question, use only the passages shown under it.
Classify each question:
- "answered": the passages answer it clearly and consistently
- "partial": they answer part of it, or only indirectly
- "conflicting": the passages give different answers
- "unanswered": the passages do not answer it
For each question return "q" (the question number), "status", "answer" (20 words or fewer: the answer, or what is missing) and "docs" (ids of the documents used, e.g. ["D1"]).
Reply with only JSON: {"results":[{"q":1,"status":"answered","answer":"...","docs":["D1"]}]}

` + items.map(it => `QUESTION ${it.n}: ${it.q}
` + it.hits.map(h => `Passage from ${h.c.doc} ${docLine(docMap.get(h.c.doc))}:
<<<
${clip(h.c.text,1200)}
>>>`).join("\n")).join("\n\n");
}
const SEV = new Set(["critical","major","minor"]);
const sev = s => SEV.has(String(s).toLowerCase()) ? String(s).toLowerCase() : "minor";
const verified = (quote, text) => { const q = norm(quote); return !!q && norm(text).includes(q.slice(0, 60)); };
async function pool(items, limit, fn){
  const out = new Array(items.length); let i = 0;
  const worker = async () => { while (i < items.length){ const k = i++; out[k] = await fn(items[k], k); } };
  await Promise.all(Array.from({length:Math.min(limit, items.length)}, worker));
  return out;
}
class Halt extends Error { constructor(code){ super(code); this.code = code; } }
const HALT_CODES = new Set(["not_granted","sampling_disabled","not_declared","capability_disabled","capability_removed","session_expired","cancelled","rate_limited"]);
async function ask(sample, prompt, signal){
  try { return await sample.json(prompt, {modelTier:"default", signal: signal || ctl?.signal, cache:false}); }
  catch(e){ if (HALT_CODES.has(e?.code)) throw new Halt(e.code); return {__error: e?.code || "upstream_error"}; }
}

/* ---------- scoring ---------- */
const W = {contra:{critical:12,major:7,minor:3}, stale:{critical:8,major:5,minor:2}, dup:{major:4,minor:2}, gap:{unanswered:6,partial:3,conflicting:2,answered:0,unchecked:0}};
const CAP = {contra:40, stale:25, dup:10, gap:25};
function score(r){
  const sum = (arr, f) => arr.reduce((s,x)=>s+f(x),0);
  const d = {
    contra: Math.min(CAP.contra, sum(r.contradictions, x=>W.contra[x.severity]||0)),
    stale: Math.min(CAP.stale, sum(r.stale, x=>W.stale[x.severity]||0)),
    dup: Math.min(CAP.dup, sum(r.duplicates, x=>W.dup[x.severity]||0)),
    gap: Math.min(CAP.gap, sum(r.gaps, x=>W.gap[x.status]||0))
  };
  const total = Math.max(0, 100 - d.contra - d.stale - d.dup - d.gap);
  const grade = total >= 80 ? ["Healthy","g-good","var(--good)"] : total >= 60 ? ["Needs attention","g-major","var(--major)"] : ["At risk","g-crit","var(--crit)"];
  return {total, d, grade};
}
function fixList(r){
  const t = id => r.docs.find(d=>d.id===id)?.title || id;
  const fixes = [];
  r.contradictions.forEach(c => fixes.push({w:W.contra[c.severity], sev:c.severity, cat:"Contradiction",
    text:`Settle "${c.topic}": ${t(c.a.doc)} and ${t(c.b.doc)} disagree.`,
    detail: c.keep==="unclear" ? c.keepReason : `Likely correct: ${t(c.keep==="A"?c.a.doc:c.b.doc)}. ${c.keepReason}`}));
  r.stale.forEach(s => fixes.push({w:W.stale[s.severity], sev:s.severity, cat:"Out of date", text:`Update ${t(s.doc)}. ${s.fix}`, detail:s.issue}));
  r.duplicates.forEach(d => fixes.push({w:W.dup[d.severity], sev:d.severity, cat:"Duplicate", text:`Merge or retire ${t(d.retire)}; ${d.overlap}% of it repeats ${t(d.keep)}.`, detail:"Two copies of the same content drift apart over time. Keep one source and link to it."}));
  r.gaps.filter(g=>g.status==="unanswered"||g.status==="partial").forEach(g => fixes.push({w:W.gap[g.status], sev:g.status==="unanswered"?"major":"minor", cat:"Gap", text:`${g.status==="unanswered"?"Add":"Complete"} an answer for "${g.question}".`, detail:g.answer}));
  return fixes.sort((a,b)=>b.w-a.w);
}

/* ---------- run ---------- */
const STEPS = [["read","Load the library"],["dup","Find duplicates"],["age","Check document dates"],["contra","Compare passages for contradictions"],["stale","Find out-of-date statements"],["gaps","Test the questions"],["score","Score and save the report"]];
function setStep(key, status, note){
  const li = document.querySelector(`#progress li[data-k="${key}"]`); if (!li) return;
  li.className = status; li.querySelector("small").textContent = note || "";
}
async function saveSettings(){
  if (!state.db) return;
  const body = {questions: $("#questions").value.split("\n").map(s=>s.trim()).filter(Boolean).slice(0,30), reviewMonths: +$("#review").value || 12};
  if (JSON.stringify(body) === state.savedSettings) return;
  try { await state.db.doc("settings/check").set(body); state.savedSettings = JSON.stringify(body); } catch {}
}
async function run(){
  if (state.running || !state.db) return;
  if (!state.library.some(isActive)){ toast("Add or approve documents in the library first."); return; }
  const asOf = $("#asOf").value || todayISO();
  const months = +$("#review").value || 12;
  const questions = $("#questions").value.split("\n").map(s=>s.trim()).filter(Boolean).slice(0, 30);
  saveSettings();
  state.running = true; ctl = new AbortController();
  $("#runBtn").disabled = true; $("#stopBtn").hidden = false;
  const prog = $("#progress"); prog.hidden = false;
  prog.innerHTML = STEPS.map(([k,l]) => `<li data-k="${k}"><span class="dot" aria-hidden="true"></span><span>${esc(l)}<small></small></span></li>`).join("");
  const notes = [];
  let contradictions = [], stale = [], gaps = [], halted = null;
  try {
    setStep("read","run");
    const lib = state.library.filter(isActive).sort((a,b)=>(a.addedAt||"").localeCompare(b.addedAt||""));
    const docs = [];
    for (const [i, d] of lib.entries()){
      setStep("read","run",`${i+1} of ${lib.length}`);
      const text = await getText(d.id);
      if (wordCount(text) >= 5) docs.push({id:`D${i+1}`, libId:d.id, title:d.title, date:d.date, kind:d.kind, text});
    }
    const docMap = new Map(docs.map(d=>[d.id,d]));
    const idx = buildIndex(docs);
    setStep("read","done",`${docs.length} documents, ${idx.chunks.length} passages`);
    setStep("dup","run");
    const duplicates = findDuplicates(idx, docs);
    setStep("dup","done", duplicates.length ? `${duplicates.length} found` : "None found");
    setStep("age","run");
    const age = ageFindings(docs, asOf, months);
    setStep("age","done", age.length ? `${age.length} past review or undated` : "All within the review period");

    const sample = await use("sample");
    const localGaps = [], askGaps = [];
    questions.forEach((q,i) => { const hits = retrieve(idx, q); if (!hits.length || hits[0].s < 0.05) localGaps.push({q:i+1, question:q, status:"unanswered", answer:"No document mentions these terms.", docs:[]}); else askGaps.push({n:i+1, q, hits}); });

    if (!sample){
      notes.push("The AI service is not available right now, so only the duplicate and date checks ran.");
      ["contra","stale","gaps"].forEach(k=>setStep(k,"skip","Needs Claude"));
      gaps = [...localGaps, ...askGaps.map(a=>({q:a.n, question:a.q, status:"unchecked", answer:"Not checked: the AI service was unavailable.", docs:[]}))];
    } else {
      try {
        const pairs = candidatePairs(idx).map((p,i)=>({...p, n:i+1}));
        setStep("contra","run", pairs.length ? `0 of ${pairs.length} pairs` : "");
        const batches = []; for (let i=0;i<pairs.length;i+=6) batches.push(pairs.slice(i,i+6));
        let doneP = 0, failed = 0;
        const res = await pool(batches, 2, async b => { const r = await ask(sample, contraPrompt(b, docMap)); doneP += b.length; setStep("contra","run",`${doneP} of ${pairs.length} pairs`); return {b, r}; });
        res.forEach(({b,r}) => {
          if (r?.__error || !Array.isArray(r?.findings)){ failed++; return; }
          r.findings.forEach(f => { const p = b.find(x=>x.n===Number(f.pair)); if (!p || !f.claimA || !f.claimB) return;
            contradictions.push({topic:String(f.topic||"Conflicting statements").slice(0,80), severity:sev(f.severity),
              a:{doc:p.a.doc, quote:String(f.claimA)}, b:{doc:p.b.doc, quote:String(f.claimB)},
              why:String(f.why||""), keep:["A","B"].includes(f.keep)?f.keep:"unclear", keepReason:String(f.keepReason||""),
              verified: verified(f.claimA,p.a.text) && verified(f.claimB,p.b.text)}); });
        });
        const seen = new Set(); contradictions = contradictions.filter(c => { const k = [norm(c.a.quote).slice(0,50), norm(c.b.quote).slice(0,50)].sort().join("|"); if (seen.has(k)) return false; seen.add(k); return true; });
        if (failed) notes.push(`${failed} of ${batches.length} contradiction batches failed and were skipped. Run the check again to retry them.`);
        setStep("contra","done", docs.length < 2 ? "Needs at least two documents" : `${pairs.length} pairs compared, ${contradictions.length} contradictions`);

        setStep("stale","run");
        const sb = []; let cur = [], size = 0;
        docs.forEach(d => { const n = Math.min(d.text.length, 7000); if (size + n > 42000 && cur.length){ sb.push(cur); cur=[]; size=0; } cur.push(d); size += n; });
        if (cur.length) sb.push(cur);
        const sres = await pool(sb, 2, b => ask(sample, stalePrompt(b, asOf)));
        let sfail = 0; const sseen = new Set();
        sres.forEach(r => { if (r?.__error || !Array.isArray(r?.findings)){ sfail++; return; }
          r.findings.forEach(f => { const d = docMap.get(String(f.doc)); if (!d || !f.quote) return; const k = d.id+"|"+norm(f.quote).slice(0,60); if (sseen.has(k)) return; sseen.add(k);
            stale.push({doc:d.id, source:"claude", quote:String(f.quote), issue:String(f.issue||""), severity:sev(f.severity), fix:String(f.fix||""), verified:verified(f.quote,d.text)}); }); });
        if (sfail) notes.push(`${sfail} out-of-date batches failed and were skipped.`);
        setStep("stale","done", `${stale.length} statements flagged`);

        setStep("gaps","run", askGaps.length ? `${askGaps.length} questions` : "No questions listed");
        let gres = [];
        if (askGaps.length){ const r = await ask(sample, gapPrompt(askGaps, docMap)); if (r?.__error || !Array.isArray(r?.results)) notes.push("The question check failed. Run the check again to retry it."); else gres = r.results; }
        gaps = [...localGaps, ...askGaps.map(a => { const g = gres.find(x=>Number(x.q)===a.n); const st = ["answered","partial","conflicting","unanswered"].includes(g?.status) ? g.status : "unchecked";
          return {q:a.n, question:a.q, status:st, answer: g ? String(g.answer||"") : "Not checked.", docs: Array.isArray(g?.docs) ? g.docs.map(String).filter(id=>docMap.has(id)) : []}; })].sort((a,b)=>a.q-b.q);
        setStep("gaps","done", `${gaps.filter(g=>g.status==="unanswered"||g.status==="partial").length} gaps`);
      } catch(e){
        if (!(e instanceof Halt)) throw e;
        halted = e.code;
        notes.push({cancelled:"Stopped before the check finished. The report shows what was completed.",
          not_granted:"Your session has expired, so only the duplicate and date checks ran. Sign in again and rerun the check.",
          rate_limited:"Today's AI allowance is used up. The report shows what was completed; try again tomorrow.",
          session_expired:"Your session expired. Sign in again and rerun the check."}[halted] || "The AI service is not available right now, so only the local checks ran.");
        STEPS.forEach(([k]) => { const li = document.querySelector(`#progress li[data-k="${k}"]`); if (li && (li.className===""||li.className==="run")) setStep(k,"skip","Not completed"); });
        if (!gaps.length) gaps = questions.map((q,i)=>({q:i+1, question:q, status:"unchecked", answer:"Not checked.", docs:[]}));
      }
    }
    setStep("score","run");
    const report = {asOf, reviewMonths:months, createdAt:new Date().toISOString(), partial: !!halted,
      docs: docs.map(({id,libId,title,date,kind})=>({id,libId,title,date,kind})),
      contradictions, stale:[...stale, ...age], duplicates, gaps, notes, passages: idx.chunks.length};
    state.report = report; state.tab = "fixes";
    try {
      const ref = await state.db.collection("reports").add({createdAt:report.createdAt, score:score(report).total, docCount:docs.length, report});
      state.reportId = ref.id;
      setStep("score","done","Saved to history");
    } catch { state.reportId = null; notes.push("The report could not be saved to history."); setStep("score","done","Not saved"); }
    renderResults(); renderHistory();
    toast(halted === "cancelled" ? "Stopped. Partial report shown." : "Health check complete.");
  } finally {
    state.running = false; $("#runBtn").disabled = !state.library.some(isActive); $("#stopBtn").hidden = true;
  }
}

/* ---------- export ---------- */
function toMarkdown(r){
  const s = score(r); const t = id => r.docs.find(d=>d.id===id)?.title || id;
  const L = [`# Knowledge Health Check`, ``, `Checked as of ${fmtDate(r.asOf)} · ${r.docs.length} documents · review period ${r.reviewMonths} months`, ``, `**Health score: ${s.total}/100 (${s.grade[0]})**`, ``,
    `| Area | Findings | Points deducted |`, `| --- | --- | --- |`,
    `| Contradictions | ${r.contradictions.length} | ${s.d.contra} |`, `| Out-of-date content | ${r.stale.length} | ${s.d.stale} |`, `| Duplicates | ${r.duplicates.length} | ${s.d.dup} |`, `| Coverage gaps | ${r.gaps.filter(g=>g.status==="unanswered"||g.status==="partial").length} | ${s.d.gap} |`, ``, `## Fixes, highest priority first`, ``];
  fixList(r).forEach((f,i)=>L.push(`${i+1}. **[${f.cat}, ${f.sev}]** ${f.text} ${f.detail}`));
  L.push(``, `## Contradictions`, ``);
  r.contradictions.forEach(c=>L.push(`### ${c.topic} (${c.severity})`, ``, `- ${t(c.a.doc)}: "${c.a.quote}"`, `- ${t(c.b.doc)}: "${c.b.quote}"`, ``, `${c.why} ${c.keep==="unclear"?"":"Likely correct: "+t(c.keep==="A"?c.a.doc:c.b.doc)+". "}${c.keepReason}`, ``));
  L.push(`## Out-of-date content`, ``);
  r.stale.forEach(x=>L.push(`- **${t(x.doc)}** (${x.severity})${x.quote?`: "${x.quote}"`:""}. ${x.issue} Fix: ${x.fix}`));
  L.push(``, `## Duplicates`, ``);
  r.duplicates.forEach(d=>L.push(`- ${t(d.retire)} repeats ${d.overlap}% of ${t(d.keep)}. Keep ${t(d.keep)}.`));
  L.push(``, `## Questions tested`, ``, `| Question | Status | Finding |`, `| --- | --- | --- |`);
  r.gaps.forEach(g=>L.push(`| ${g.question.replace(/\|/g,"/")} | ${g.status} | ${String(g.answer).replace(/\|/g,"/")} |`));
  L.push(``, `## Documents checked`, ``); r.docs.forEach(d=>L.push(`- ${d.id}: ${d.title} (${fmtDate(d.date)})`));
  if (r.notes.length){ L.push(``, `## Notes`, ``); r.notes.forEach(n=>L.push(`- ${n}`)); }
  return L.join("\n");
}
async function exportReport(){
  if (!state.report) return;
  const md = toMarkdown(state.report);
  const dl = await use("downloads");
  if (dl){
    try { await dl.save({filename:`knowledge-health-check-${state.report.asOf}.md`, data:md}); toast("Report saved."); return; }
    catch(e){ if (e?.code === "declined") return; }
  }
  try { await navigator.clipboard.writeText(md); toast("Report copied as Markdown."); }
  catch { toast("Saving is not available here, and copying failed too."); }
}

/* ---------- render: library ---------- */
function renderLibrary(){
  const active = state.library.filter(isActive);
  $("#libCount").textContent = active.length;
  $("#libSearch").hidden = active.length < 6;
  renderReview();
  const shelf = $("#shelf");
  if (!state.db){ shelf.innerHTML = ""; return; }
  if (!active.length){
    shelf.innerHTML = state.library.length ? `<li class="empty">No approved documents yet. Documents waiting for review are listed above.</li>` : `<li class="empty-state"><h3 style="font-size:18px">The library is empty</h3><p>Add your first document with the form on the left. Each one is read, dated and saved here, ready for a health check.</p></li>`;
    return;
  }
  const f = norm(state.filter);
  const items = active.filter(d => !f || norm(d.title + " " + (d.category||"")).includes(f));
  if (!items.length){ shelf.innerHTML = `<li class="empty">No documents match "${esc(state.filter)}".</li>`; return; }
  shelf.innerHTML = items.map(d => `<li class="entry">
      <div style="display:flex;flex-direction:column;gap:4px;min-width:0">
        <span class="t">${esc(d.title)}</span>
        <span class="m"><span class="chip s-plain">${esc(d.kind||"TEXT")}</span>${d.category?`<span class="chip s-plain">${esc(d.category)}</span>`:""}<span>Dated <b>${esc(fmtDate(d.date))}</b></span><span><b>${(d.words||0).toLocaleString()}</b> words</span><span>Added ${esc(fmtDate((d.addedAt||"").slice(0,10)))}</span></span>
      </div>
      <div class="acts">
        <button class="btn small" type="button" data-view-text="${esc(d.id)}" aria-expanded="${state.openText.has(d.id)}">${state.openText.has(d.id)?"Hide text":"View text"}</button>
        ${d.file?`<a class="btn small" href="/_blob/${esc(d.file)}" target="_blank" rel="noopener">Open original</a>`:""}
        <button class="btn small danger${state.armed===d.id?" armed":""}" type="button" data-remove="${esc(d.id)}">${state.armed===d.id?"Confirm remove":"Remove"}</button>
      </div>
      ${state.openText.has(d.id)?`<pre class="preview text" id="text-${esc(d.id)}" style="max-height:260px">${textCache.has(d.id)?esc(textCache.get(d.id).slice(0,6000)) + (textCache.get(d.id).length>6000?"\n…":""):"Loading…"}</pre>`:""}
    </li>`).join("");
}

/* ---------- render: check ---------- */
function srcLine(r, id){ const d = r.docs.find(x=>x.id===id); return `<span class="src"><span class="id">${esc(id)}</span><span>${esc(d?.title||id)}</span><span>· ${esc(fmtDate(d?.date))}</span></span>`; }
const chip = (s, label) => `<span class="chip s-${s}">${esc(label||s)}</span>`;
function renderCheckScope(){
  const n = state.library.filter(isActive).length;
  $("#checkScope").textContent = n ? `The check reads all ${n} document${n===1?"":"s"} in the library.${n<2?" Add a second document to look for contradictions and duplicates.":""}` : "The library is empty. Add documents in the Library tab first.";
  $("#runBtn").disabled = !n || state.running || !state.db;
}
function renderHistory(){
  const ul = $("#history");
  if (!state.reports.length){ ul.innerHTML = `<li class="hint">None yet.</li>`; return; }
  ul.innerHTML = state.reports.map(r => `<li><button type="button" data-report="${esc(r.id)}" aria-current="${state.reportId===r.id}"><span>${esc(fmtDate((r.createdAt||"").slice(0,10)))} · ${r.docCount||0} docs</span><span class="sc">${r.score ?? "–"}/100</span></button></li>`).join("");
}
function renderResults(){
  const el = $("#results"); const r = state.report;
  if (!r){
    el.innerHTML = `<div class="empty-state"><h3 style="font-size:18px">No report yet</h3><p>${state.library.length ? "Run a health check to score the library and get a ranked list of fixes. A library of 10 to 20 documents takes one to three minutes." : "Add documents to the library, then run a health check here."}</p></div>`;
    $("#stamp").textContent = ""; return;
  }
  const s = score(r);
  const act = state.library.filter(isActive);
  const changed = act.length !== r.docs.length || act.some(d => (d.reviewedAt||d.addedAt||"") > r.createdAt) || r.docs.some(d => d.libId && !act.find(x=>x.id===d.libId));
  const gapsOpen = r.gaps.filter(g=>g.status==="unanswered"||g.status==="partial");
  const count = (arr) => ({c:arr.filter(x=>x.severity==="critical").length, m:arr.filter(x=>x.severity==="major").length});
  const cc = count(r.contradictions), sc = count(r.stale);
  const tabs = [["fixes","Fix list",fixList(r).length],["contra","Contradictions",r.contradictions.length],["stale","Out of date",r.stale.length],["dup","Duplicates",r.duplicates.length],["gaps","Questions",r.gaps.length]];
  $("#stamp").textContent = `Last check · ${fmtDate(r.createdAt.slice(0,10))}`;
  el.innerHTML = `
  ${changed ? `<p class="warnbox">The library has changed since this check. Run the check again to include the latest documents.</p>` : ""}
  <div class="summary">
    <section class="score" aria-label="Health score">
      <div class="label">Knowledge health · ${r.docs.length} documents · ${r.passages} passages</div>
      <div class="big"><span class="num">${s.total}</span><span class="of">/ 100</span><span class="grade ${s.grade[1]}">${s.grade[0]}</span></div>
      <div class="meter" role="img" aria-label="Score ${s.total} out of 100"><i style="width:${s.total}%;background:${s.grade[2]}"></i></div>
      <div class="scale" aria-hidden="true"><span style="left:0">0</span><span style="left:60%">60</span><span style="left:80%">80</span><span style="left:100%">100</span></div>
      <ul class="deduct">
        <li><span>Contradictions</span><b>−${s.d.contra}</b></li>
        <li><span>Out-of-date content</span><b>−${s.d.stale}</b></li>
        <li><span>Duplicates</span><b>−${s.d.dup}</b></li>
        <li><span>Coverage gaps</span><b>−${s.d.gap}</b></li>
      </ul>
      <div class="actions"><button class="btn" type="button" id="exportBtn">Save report (.md)</button></div>
    </section>
    <div class="tiles">
      <button class="tile" type="button" data-tab="contra"><span class="n">${r.contradictions.length}</span><span class="k">Contradictions</span><span class="sev">${cc.c} critical · ${cc.m} major</span></button>
      <button class="tile" type="button" data-tab="stale"><span class="n">${r.stale.length}</span><span class="k">Out-of-date items</span><span class="sev">${sc.c} critical · ${sc.m} major</span></button>
      <button class="tile" type="button" data-tab="dup"><span class="n">${r.duplicates.length}</span><span class="k">Duplicate documents</span><span class="sev">pairs with heavy overlap</span></button>
      <button class="tile" type="button" data-tab="gaps"><span class="n">${gapsOpen.length}</span><span class="k">Coverage gaps</span><span class="sev">of ${r.gaps.length} questions tested</span></button>
    </div>
  </div>
  ${r.notes.length ? `<ul class="notes">${r.notes.map(n=>`<li>${esc(n)}</li>`).join("")}</ul>` : ""}
  <div class="tabs" role="tablist">${tabs.map(([k,l,n])=>`<button class="tab" role="tab" type="button" id="tab-${k}" aria-selected="${state.tab===k}" data-tab="${k}">${l}<span class="c">${n}</span></button>`).join("")}</div>
  <section class="list" role="tabpanel" aria-labelledby="tab-${state.tab}">${renderTab(r)}</section>`;
}
function renderTab(r){
  const t = id => r.docs.find(d=>d.id===id)?.title || id;
  const order = {critical:0,major:1,minor:2};
  if (state.tab === "fixes"){
    const f = fixList(r);
    if (!f.length) return `<p class="empty">Nothing to fix. The documents agree, look current and answer every question tested.</p>`;
    return `<div>${f.map((x,i)=>`<div class="fix"><span class="rank">${i+1}</span><div class="body"><div class="meta">${chip(x.sev)}${chip("plain",x.cat)}</div><strong>${esc(x.text)}</strong><span class="why">${esc(x.detail)}</span></div></div>`).join("")}</div>`;
  }
  if (state.tab === "contra"){
    if (!r.contradictions.length) return `<p class="empty">No contradictions found between the passages compared.</p>`;
    return [...r.contradictions].sort((a,b)=>order[a.severity]-order[b.severity]).map(c=>`<article class="card ${c.severity}">
      <div class="hd">${chip(c.severity)}<h3>${esc(c.topic)}</h3></div>
      <div class="vs">
        <div class="side${c.keep==="A"?" keep":""}">${srcLine(r,c.a.doc)}<blockquote>“${esc(c.a.quote)}”</blockquote>${c.keep==="A"?`<span class="chip s-ok">Likely correct</span>`:""}</div>
        <div class="side${c.keep==="B"?" keep":""}">${srcLine(r,c.b.doc)}<blockquote>“${esc(c.b.quote)}”</blockquote>${c.keep==="B"?`<span class="chip s-ok">Likely correct</span>`:""}</div>
      </div>
      <p class="why">${esc(c.why)}</p>
      <p class="keepline"><strong>${c.keep==="unclear"?"Needs an owner's decision.":"Recommendation."}</strong> ${esc(c.keepReason)}</p>
      ${c.verified===false?`<p class="warn">A quote could not be matched word for word in the source. Check the original before acting.</p>`:""}
    </article>`).join("");
  }
  if (state.tab === "stale"){
    if (!r.stale.length) return `<p class="empty">Nothing looks out of date.</p>`;
    return [...r.stale].sort((a,b)=>order[a.severity]-order[b.severity]).map(x=>`<article class="card ${x.severity}">
      <div class="hd">${chip(x.severity)}${chip("plain", x.source==="age"?"Document date":"Statement")}</div>
      ${srcLine(r,x.doc)}
      ${x.quote?`<blockquote>“${esc(x.quote)}”</blockquote>`:""}
      <p>${esc(x.issue)}</p><p class="why"><strong>Fix:</strong> ${esc(x.fix)}</p>
      ${x.verified===false?`<p class="warn">The quote could not be matched word for word in the source.</p>`:""}
    </article>`).join("");
  }
  if (state.tab === "dup"){
    if (!r.duplicates.length) return `<p class="empty">No documents repeat each other heavily.</p>`;
    return r.duplicates.map(d=>`<article class="card ${d.severity}">
      <div class="hd">${chip(d.severity)}<h3>${d.overlap}% overlap</h3></div>
      <div class="vs"><div class="side">${srcLine(r,d.retire)}<span class="chip s-plain">Merge or retire</span></div><div class="side keep">${srcLine(r,d.keep)}<span class="chip s-ok">Keep, newer</span></div></div>
      <p class="why">Repeated content drifts apart when only one copy is updated. Keep one source and point the other to it.</p></article>`).join("");
  }
  const lab = {answered:["ok","Answered"],partial:["major","Partial"],conflicting:["critical","Conflicting"],unanswered:["critical","Unanswered"],unchecked:["plain","Not checked"]};
  if (!r.gaps.length) return `<p class="empty">No questions were tested. List the questions people ask, then run the check again.</p>`;
  return r.gaps.map(g=>`<article class="card ${g.status==="partial"?"major":(g.status==="unanswered"||g.status==="conflicting")?"critical":""}">
    <div class="hd">${chip(lab[g.status][0], lab[g.status][1])}<h3>${esc(g.question)}</h3></div>
    <p>${esc(g.answer)}</p>${g.docs?.length?`<p class="why">Sources: ${g.docs.map(id=>esc(t(id))).join("; ")}</p>`:""}</article>`).join("");
}
function setView(v){
  state.view = v;
  ["library","check","ask"].forEach(k => { $(`#view-${k}`).hidden = k !== v; $(`#nav-${k}`).setAttribute("aria-selected", String(k===v)); });
  try { history.replaceState(null, "", "#" + v); } catch {}
}


/* ---------- ask (answers from the library, with cited passages) ---------- */
const chat = { turns:[], busy:false, idx:null, key:"", ctl:null };
const SMALL_LIBRARY = 40000;   // characters: below this, every passage is sent; above it, only the best matches
async function askIndex(){
  const docs = state.library.filter(isActive);
  const key = docs.map(d => d.id).sort().join(",");
  if (chat.idx && chat.key === key) return chat.idx;
  const full = await Promise.all(docs.map(async d => ({...d, text: await getText(d.id)})));
  chat.idx = { idx: buildIndex(full), docs: full, chars: full.reduce((n,d)=>n+d.text.length,0) }; chat.key = key;
  return chat.idx;
}
function pickPassages(ix, query){
  const { idx } = ix;
  if (ix.chars <= SMALL_LIBRARY) return idx.chunks.slice();
  const v = idx.vec(query);
  const ranked = idx.chunks.map((c,i) => ({c, i, s:cos(v,c.vec)})).filter(x => x.s > 0.02).sort((a,b)=>b.s-a.s);
  const keep = new Map();
  ranked.slice(0,10).forEach((x,rank) => {
    keep.set(x.i, x.c);
    if (rank < 3) [x.i-1, x.i+1].forEach(j => { const n = idx.chunks[j]; if (n && n.doc === x.c.doc) keep.set(j, n); });
  });
  let total = 0; const out = [];
  for (const [i,c] of [...keep.entries()].sort((a,b)=>a[0]-b[0])){ if (total + c.text.length > 16000) break; total += c.text.length; out.push(c); }
  return out;
}
function askPrompt(question, passages, docs, history){
  const byId = new Map(docs.map(d => [d.id, d]));
  const hist = history.length ? "Conversation so far (for context only; facts must still come from the passages):\n" + history.map(t => (t.role==="user"?"User: ":"Assistant: ") + clip(t.text, 600)).join("\n") + "\n\n" : "";
  const ps = passages.map((c,i) => `[P${i+1}] from ${docLine(byId.get(c.doc) || {title:c.doc})}\n${c.text}`).join("\n\n");
  return `You answer questions about an organisation using ONLY the passages below, taken from its document library.
Rules:
- Use only facts stated in the passages. Never use outside knowledge or guess.
- If the passages do not answer the question, set status to "not_found" and say briefly what the library does not cover.
- If the passages answer only part of it, set status to "partial" and say what is missing.
- If documents disagree, say so, give each version with its document title and date, and point out which is newer.
- Be concise: plain English, at most about 150 words. Do not mention "passages" or passage numbers in the answer text.
- Cite every passage you relied on, with a short exact quote (under 25 words) copied from that passage.

${hist}Question: ${question}

Passages:
${ps}

Reply with JSON only, in this shape:
{"status":"answered"|"partial"|"not_found","answer":"...","citations":[{"passage":"P1","quote":"exact words from P1"}]}`;
}
const ASK_ERRORS = { rate_limited:"The AI service is busy or today's allowance has been used. Try again later.", not_granted:"Your session has expired. Sign in again to keep asking questions.", quota_exceeded:"Today's AI allowance has been used. Try again tomorrow.", cancelled:"Stopped." };
async function askQuestion(question){
  question = question.trim(); if (!question || chat.busy) return;
  if (!state.library.some(isActive)){ toast("Add or approve documents in the library first."); return; }
  const sample = await use("sample");
  if (!sample){ toast("The AI service is not available."); return; }
  const history = chat.turns.filter(t => !t.error).slice(-4);
  chat.turns.push({role:"user", text:question});
  const bot = {role:"bot", pending:true, text:""}; chat.turns.push(bot);
  chat.busy = true; renderChat();
  try {
    const ix = await askIndex();
    const prevQ = [...history].reverse().find(t => t.role==="user")?.text || "";
    const query = wordCount(question) < 8 && prevQ ? question + " " + prevQ : question;
    const passages = pickPassages(ix, query);
    if (!passages.length){ Object.assign(bot, {status:"not_found", text:"I couldn't find anything in the library about that."}); return; }
    chat.ctl = new AbortController();
    const r = await sample.json(askPrompt(question, passages, ix.docs, history), {signal: chat.ctl.signal, cache:false});
    const byId = new Map(ix.docs.map(d => [d.id, d]));
    const seen = new Set();
    const cites = (Array.isArray(r?.citations) ? r.citations : []).map(c => {
      const n = parseInt(String(c?.passage||"").replace(/\D/g,""),10); const p = passages[n-1]; if (!p) return null;
      const ok = verified(c.quote, p.text); const k = p.id + "|" + (ok ? norm(c.quote) : "");
      if (seen.has(k)) return null; seen.add(k);
      const d = byId.get(p.doc) || {};
      return { title:d.title || "Untitled", date:d.date, quote: ok ? String(c.quote).trim() : clip(p.text, 220) };
    }).filter(Boolean);
    const status = ["answered","partial","not_found"].includes(r?.status) ? r.status : "answered";
    if (!r || typeof r.answer !== "string" || !r.answer.trim()) throw Object.assign(new Error("The AI service returned an empty answer. Try asking again."), {code:"upstream_error"});
    Object.assign(bot, {status, text:r.answer.trim(), cites: status === "not_found" ? [] : cites});
  } catch(e){
    Object.assign(bot, {error:true, text: ASK_ERRORS[e?.code] || e?.message || "Something went wrong. Try asking again."});
  } finally {
    bot.pending = false; chat.busy = false; chat.ctl = null; renderChat();
  }
}
function renderChat(){
  const box = $("#chat"); if (!box) return;
  const n = state.library.filter(isActive).length;
  $("#askScope").textContent = n ? `Answers come only from the ${n} approved document${n===1?"":"s"} in your library, with the passages they rely on.` : "Add or approve documents in the library, then ask questions about them here.";
  $("#askBtn").disabled = chat.busy || !n || !state.db; $("#askInput").disabled = !n || !state.db;
  $("#askClear").hidden = !chat.turns.length || chat.busy;
  if (!chat.turns.length){ box.innerHTML = `<p class="empty">${n ? "Ask anything the documents should answer, such as a policy, a figure or a process. Follow-up questions keep the context of the conversation." : "There is nothing to ask about yet."}</p>`; return; }
  box.innerHTML = chat.turns.map(t => {
    if (t.role === "user") return `<div class="msg user">${esc(t.text)}</div>`;
    if (t.pending) return `<div class="msg bot"><span class="thinking">Looking through your documents…</span></div>`;
    const cls = t.error ? "error" : t.status === "not_found" ? "notfound" : "";
    const lead = t.status === "partial" ? `<div class="hd" style="margin-bottom:6px">${chip("major","Partly answered")}</div>` : t.status === "not_found" ? `<div class="hd" style="margin-bottom:6px">${chip("major","Not in the library")}</div>` : "";
    const cites = t.cites?.length ? `<div class="cites">${t.cites.map((c,i)=>`<div class="cite"><span class="n">[${i+1}]</span><strong>${esc(c.title)}</strong> <span class="hint">· ${esc(fmtDate(c.date))}</span><q>${esc(c.quote)}</q></div>`).join("")}</div>` : "";
    return `<div class="msg bot ${cls}">${lead}<div class="txt">${esc(t.text)}</div>${cites}</div>`;
  }).join("");
  box.lastElementChild?.scrollIntoView({block:"nearest", behavior:"smooth"});
}
$("#askForm").addEventListener("submit", e => { e.preventDefault(); const v = $("#askInput").value; if (!v.trim() || chat.busy) return; $("#askInput").value = ""; askQuestion(v); });
$("#askInput").addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing){ e.preventDefault(); $("#askForm").requestSubmit(); } });
$("#askClear").addEventListener("click", () => { chat.ctl?.abort(); chat.turns = []; renderChat(); $("#askInput").focus(); });

/* ---------- events ---------- */
const fi = $("#fileInput"), drop = $("#drop");
fi.addEventListener("change", e => { pickFile(e.target.files?.[0]); fi.value = ""; });
["dragenter","dragover"].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add("over"); }));
["dragleave","drop"].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove("over"); }));
drop.addEventListener("drop", e => { const fs = e.dataTransfer?.files || []; if (fs.length > 1) toast("Add one document at a time. The first file is open for review."); pickFile(fs[0]); });
drop.addEventListener("keydown", e => { if (e.key==="Enter"||e.key===" "){ e.preventDefault(); fi.click(); } });
drop.tabIndex = 0;
$("#pasteBtn").addEventListener("click", () => { if (!state.db){ toast("The library is not available in this view."); return; } startDraft({pasted:true, kind:"TEXT", title:"", text:"", words:0, date:"", dateSource:""}); });
$("#cancelBtn").addEventListener("click", resetIntake);
$("#intake").addEventListener("submit", submitDraft);
$("#inTitle").addEventListener("input", updateDraftWarn);
$("#libSearch").addEventListener("input", e => { state.filter = e.target.value; renderLibrary(); });
$("#questions").addEventListener("blur", saveSettings);
$("#review").addEventListener("change", saveSettings);
let armTimer;
document.addEventListener("click", async e => {
  const nav = e.target.closest("[data-view]"); if (nav){ setView(nav.dataset.view); return; }
  const vt = e.target.closest("[data-view-text]");
  if (vt){ const id = vt.dataset.viewText; if (state.openText.has(id)) state.openText.delete(id); else { state.openText.add(id); getText(id).then(renderLibrary).catch(()=>toast("Could not load the text.")); } renderLibrary(); return; }
  const rm = e.target.closest("[data-remove]");
  if (rm){
    const id = rm.dataset.remove;
    if (state.armed !== id){ state.armed = id; renderLibrary(); clearTimeout(armTimer); armTimer = setTimeout(()=>{ state.armed = null; renderLibrary(); }, 5000); return; }
    state.armed = null; clearTimeout(armTimer);
    const doc = state.library.find(d=>d.id===id); if (!doc) return;
    rm.disabled = true; rm.textContent = "Removing…";
    try { await removeDocument(doc); toast(`Removed "${doc.title}".`); } catch { toast("Could not remove the document. Try again."); renderLibrary(); }
    return;
  }
  const ap = e.target.closest("[data-approve]");
  if (ap){
    const d = state.library.find(x => x.id === ap.dataset.approve); if (!d) return;
    ap.disabled = true;
    try { await state.db.doc(`library/${d.id}`).update({status:"active", reviewDecision:"approved", reviewedAt:new Date().toISOString()}); toast(`Approved "${d.title}". It is now in the library.`); }
    catch { ap.disabled = false; toast("Could not approve the document. Try again."); }
    return;
  }
  const ar = e.target.closest("[data-approve-replace]");
  if (ar){
    const id = ar.dataset.approveReplace, key = "replace:" + id;
    if (state.armed !== key){ state.armed = key; renderLibrary(); clearTimeout(armTimer); armTimer = setTimeout(()=>{ state.armed = null; renderLibrary(); }, 5000); return; }
    state.armed = null; clearTimeout(armTimer);
    const d = state.library.find(x => x.id === id); if (!d) return;
    ar.disabled = true; ar.textContent = "Working…";
    const older = [...new Set((d.conflicts||[]).map(c => c.existingId))].map(oid => state.library.find(x => x.id === oid && isActive(x))).filter(Boolean);
    try {
      for (const od of older) await removeDocument(od);
      await state.db.doc(`library/${id}`).update({status:"active", reviewDecision:"approved, older version removed", replaced:older.map(o => o.title), reviewedAt:new Date().toISOString()});
      toast(`Approved "${d.title}" and removed ${older.length} older document${older.length===1?"":"s"}.`);
    } catch { toast("Could not finish. Check the library and try again."); renderLibrary(); }
    return;
  }
  const rj = e.target.closest("[data-reject]");
  if (rj){
    const id = rj.dataset.reject, key = "reject:" + id;
    if (state.armed !== key){ state.armed = key; renderLibrary(); clearTimeout(armTimer); armTimer = setTimeout(()=>{ state.armed = null; renderLibrary(); }, 5000); return; }
    state.armed = null; clearTimeout(armTimer);
    const d = state.library.find(x => x.id === id); if (!d) return;
    rj.disabled = true; rj.textContent = "Rejecting…";
    try { await removeDocument(d); toast(`Rejected "${d.title}". It was not added to the library.`); }
    catch { toast("Could not reject the document. Try again."); renderLibrary(); }
    return;
  }
  const rk = e.target.closest("[data-recheck]");
  if (rk){ runConflictCheck(rk.dataset.recheck); return; }
  const hb = e.target.closest("[data-report]");
  if (hb){ const r = state.reports.find(x=>x.id===hb.dataset.report); if (r?.report){ state.report = r.report; state.reportId = r.id; state.tab = "fixes"; renderResults(); renderHistory(); } return; }
  const tb = e.target.closest("[data-tab]");
  if (tb){ state.tab = tb.dataset.tab; renderResults(); document.getElementById("tab-"+state.tab)?.focus(); return; }
  if (e.target.id === "exportBtn") exportReport();
});
$("#runBtn").addEventListener("click", () => run().catch(err => { console.error(err); toast("The check failed unexpectedly. Try again."); }));
$("#stopBtn").addEventListener("click", () => ctl?.abort());

/* ---------- start ---------- */
$("#asOf").value = todayISO();
{ const n = document.getElementById("storageNote"); if (n) n.textContent = window.__KHC?.mode === "server" ? "Your documents are stored on the server, private to your account, so you can reach them from any device." : "Your documents stay in this browser on this device. Short passages are sent to the AI service only while a check runs."; }
setView(location.hash === "#check" ? "check" : location.hash === "#ask" ? "ask" : "library");
renderLibrary(); renderResults(); renderHistory(); renderCheckScope(); renderChat();
(async () => {
  const db = await use("db");
  if (!db){ $("#blocked").hidden = false; $("#drop").style.pointerEvents = "none"; $("#pasteBtn").disabled = true; renderCheckScope(); return; }
  state.db = db;
  state.assets = await use("assets");
  db.collection("library").orderBy("addedAt","desc").onSnapshot(snap => {
    state.library = snap.docs.map(d => ({id:d.id, ...d.data()}));
    if (!state.draft) $("#addTitle").textContent = state.library.length ? "Add another document" : "Add a document";
    renderLibrary(); renderCheckScope(); renderChat(); if (state.report) renderResults();
  }, err => { const b = $("#blocked"); b.hidden = false; const m = err && (err.message || err.code); if (m) b.textContent = "Your document library could not be opened. Reload the page or sign in again. (Details: " + m + ")"; console.error("Library error", err); });
  db.collection("reports").orderBy("createdAt","desc").limit(20).onSnapshot(snap => {
    state.reports = snap.docs.map(d => ({id:d.id, ...d.data()}));
    if (!state.report && state.reports[0]?.report){ state.report = state.reports[0].report; state.reportId = state.reports[0].id; renderResults(); }
    renderHistory();
  }, () => {});
  try {
    const s = await db.doc("settings/check").get();
    if (s.exists){ const v = s.data(); if (Array.isArray(v.questions) && !$("#questions").value) $("#questions").value = v.questions.join("\n"); if (v.reviewMonths) $("#review").value = String(v.reviewMonths); state.savedSettings = JSON.stringify({questions:v.questions||[], reviewMonths:v.reviewMonths||12}); }
  } catch {}
  const sample = await use("sample");
  $("#claudeHint").textContent = sample ? "Each run sends short passages to the AI service (Google Gemini) for comparison. Nothing is stored there by this app." : "The AI service is not available. Duplicate and date checks still run.";
})();
})();
