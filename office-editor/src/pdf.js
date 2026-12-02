// The PDF page of Office (pdf.js to show it, pdf-lib to save changes): view a PDF, and — when the app allows editing —
// draw on it, highlight, cover with white, add text (any language: the text is put in as a picture), rotate or delete
// pages, then Save. The phone shows this page in a WebView, the web in an iframe.
//   app → page:  window.officeLoad({ url, dark, editable, startEditing })   (the page says "ready" first)
//                window.officeTheme({ dark })
//   page → app:  { type: "ready" } | { type: "loaded", pages } | { type: "error", message }
//                { type: "dirty", dirty }  (unsaved changes or not)
//                { type: "saved", b64 }    (the new PDF, base64 — the app uploads it and keeps it in place of the old one)
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { degrees, LineCapStyle, PDFDocument, rgb } from "pdf-lib";

pdfjs.GlobalWorkerOptions.workerSrc = "pdf.worker.min.mjs";

const post = (m) => {
  const s = JSON.stringify(m);
  if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(s);
  else if (window.parent !== window) window.parent.postMessage(s, "*");
};
const $ = (id) => document.getElementById(id);
const pagesEl = $("pages");
const counter = $("counter");

let loaded = false;
let pdf = null; // pdf.js document
let srcUrl = "";
let editable = false;
let editing = false;
let tool = "hand"; // hand | pen | hl | text | white
let color = "#e11d48";
let size = 2; // 1 small · 2 medium · 3 large
let current = 1; // page most in view
/** per page (1-based): { holder, canvas, overlay, vp, rendered } */
const pages = new Map();
/** per page: the changes to draw on it */
const edits = new Map();
/** per page: extra rotation (0 / 90 / 180 / 270) */
const turns = new Map();
const deleted = new Set();
/** what Undo takes back */
const undo = [];

const COLORS = ["#111827", "#e11d48", "#2563eb", "#16a34a", "#f59e0b"];
const PEN = [0, 1.2, 2.4, 4.5];
const TEXT = [0, 11, 16, 24];

// ── drawing the pages ───────────────────────────────────────────────────────────────────────────────────────────────
function rotationOf(n, page) { return ((page.rotate || 0) + (turns.get(n) || 0)) % 360; }

async function render(n) {
  const p = pages.get(n);
  if (!p || deleted.has(n)) return;
  const page = await pdf.getPage(n);
  const rot = rotationOf(n, page);
  const base = page.getViewport({ scale: 1, rotation: rot });
  p.holder.style.aspectRatio = `${base.width} / ${base.height}`;
  const width = p.holder.clientWidth || window.innerWidth;
  const ratio = Math.min(window.devicePixelRatio || 1, 3);
  const vp = page.getViewport({ scale: (width / base.width) * ratio, rotation: rot });
  const canvas = document.createElement("canvas");
  canvas.width = Math.floor(vp.width);
  canvas.height = Math.floor(vp.height);
  const overlay = document.createElement("canvas");
  overlay.width = canvas.width;
  overlay.height = canvas.height;
  overlay.className = "overlay";
  p.holder.replaceChildren(canvas, overlay);
  p.canvas = canvas; p.overlay = overlay; p.vp = vp; p.rendered = true;
  hookOverlay(n);
  await page.render({ canvas, canvasContext: canvas.getContext("2d"), viewport: vp }).promise;
  paint(n);
}

/** pdf point → overlay pixel */
const toView = (vp, x, y) => { const [a, b] = vp.convertToViewportPoint(x, y); return { x: a, y: b }; };
/** overlay pixel → pdf point */
const toPdf = (vp, x, y) => { const [a, b] = vp.convertToPdfPoint(x, y); return { x: a, y: b }; };

const images = new Map(); // text pictures (data URL → Image)
function imageOf(src) {
  let img = images.get(src);
  if (!img) { img = new Image(); img.onload = () => pages.forEach((_, n) => paint(n)); img.src = src; images.set(src, img); }
  return img;
}

/** draw this page's changes on its overlay */
function paint(n) {
  const p = pages.get(n);
  if (!p?.overlay) return;
  const ctx = p.overlay.getContext("2d");
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, p.overlay.width, p.overlay.height);
  const scale = p.vp.scale;
  for (const e of edits.get(n) ?? []) {
    if (e.type === "pen" && e.pts.length) {
      ctx.strokeStyle = e.color; ctx.lineWidth = e.w * scale; ctx.lineCap = "round"; ctx.lineJoin = "round";
      ctx.beginPath();
      e.pts.forEach(([x, y], i) => { const v = toView(p.vp, x, y); if (i) ctx.lineTo(v.x, v.y); else ctx.moveTo(v.x, v.y); });
      if (e.pts.length === 1) { const v = toView(p.vp, e.pts[0][0], e.pts[0][1]); ctx.lineTo(v.x + 0.1, v.y); }
      ctx.stroke();
    } else if (e.type === "hl" || e.type === "white") {
      const a = toView(p.vp, e.r[0], e.r[1]), b = toView(p.vp, e.r[2], e.r[3]);
      ctx.fillStyle = e.type === "hl" ? "rgba(255, 221, 0, 0.38)" : "#ffffff";
      ctx.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(a.x - b.x), Math.abs(a.y - b.y));
      if (e.type === "white") { ctx.strokeStyle = "rgba(0,0,0,0.08)"; ctx.lineWidth = 1; ctx.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(a.x - b.x), Math.abs(a.y - b.y)); }
    } else if (e.type === "text") {
      const img = imageOf(e.png);
      if (!img.complete || !img.naturalWidth) continue;
      // the picture's corners: bottom-left (bl), its width along u and its height along v (pdf space)
      const rad = (e.a * Math.PI) / 180, ux = Math.cos(rad), uy = Math.sin(rad), vx = -uy, vy = ux;
      const p0 = toView(p.vp, e.bl[0], e.bl[1]);
      const px = toView(p.vp, e.bl[0] + ux * e.w, e.bl[1] + uy * e.w);
      const tl = toView(p.vp, e.bl[0] + vx * e.h, e.bl[1] + vy * e.h);
      ctx.setTransform((px.x - p0.x) / img.naturalWidth, (px.y - p0.y) / img.naturalWidth, (p0.x - tl.x) / img.naturalHeight, (p0.y - tl.y) / img.naturalHeight, tl.x, tl.y);
      ctx.drawImage(img, 0, 0);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
  }
}

// ── editing ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const dirty = () => undo.length > 0;
function changed() { post({ type: "dirty", dirty: dirty() }); $("save").disabled = !dirty(); $("undo").disabled = !dirty(); }
function add(n, e) { (edits.get(n) ?? edits.set(n, []).get(n)).push(e); undo.push({ kind: "edit", n }); paint(n); changed(); }

function hookOverlay(n) {
  const p = pages.get(n);
  const o = p.overlay;
  let drawing = null;
  const at = (ev) => {
    const r = o.getBoundingClientRect();
    return { x: ((ev.clientX - r.left) * o.width) / r.width, y: ((ev.clientY - r.top) * o.height) / r.height };
  };
  o.addEventListener("pointerdown", (ev) => {
    if (!editing || tool === "hand") return;
    ev.preventDefault();
    if (tool === "text") { startText(n, ev); return; }
    o.setPointerCapture(ev.pointerId);
    const v = at(ev), q = toPdf(p.vp, v.x, v.y);
    if (tool === "pen") {
      drawing = { type: "pen", color, w: PEN[size], pts: [[q.x, q.y]] };
      (edits.get(n) ?? edits.set(n, []).get(n)).push(drawing);
    } else {
      drawing = { type: tool, r: [q.x, q.y, q.x, q.y] };
      (edits.get(n) ?? edits.set(n, []).get(n)).push(drawing);
    }
    paint(n);
  });
  o.addEventListener("pointermove", (ev) => {
    if (!drawing) return;
    ev.preventDefault();
    const v = at(ev), q = toPdf(p.vp, v.x, v.y);
    if (drawing.type === "pen") drawing.pts.push([q.x, q.y]); else { drawing.r[2] = q.x; drawing.r[3] = q.y; }
    paint(n);
  });
  const end = () => {
    if (!drawing) return;
    const d = drawing;
    drawing = null;
    // a tap with the box tools (no size) does nothing
    if (d.type !== "pen" && Math.abs(d.r[0] - d.r[2]) < 2 && Math.abs(d.r[1] - d.r[3]) < 2) { edits.get(n).pop(); paint(n); return; }
    undo.push({ kind: "edit", n });
    changed();
  };
  o.addEventListener("pointerup", end);
  o.addEventListener("pointercancel", end);
}

/** Text: a box where you tapped; Enter (or tapping elsewhere) puts it on the page */
function startText(n, ev) {
  const p = pages.get(n);
  const r = p.overlay.getBoundingClientRect();
  const box = document.createElement("textarea");
  box.className = "textbox";
  const cssPx = (TEXT[size] * p.vp.scale) / (p.overlay.width / r.width);
  box.style.left = `${ev.clientX - r.left}px`;
  box.style.top = `${ev.clientY - r.top}px`;
  box.style.fontSize = `${cssPx}px`;
  box.style.color = color;
  box.rows = 1;
  box.placeholder = "Type here";
  p.holder.appendChild(box);
  setTimeout(() => box.focus(), 0);
  const tapX = ((ev.clientX - r.left) * p.overlay.width) / r.width, tapY = ((ev.clientY - r.top) * p.overlay.height) / r.height;
  let done = false;
  const commit = () => {
    if (done) return;
    done = true;
    const text = box.value.replace(/\s+$/, "");
    box.remove();
    if (!text) return;
    add(n, textItem(p.vp, tapX, tapY, text, TEXT[size], color));
  };
  box.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); commit(); } if (e.key === "Escape") { done = true; box.remove(); } });
  box.addEventListener("input", () => { box.style.height = "auto"; box.style.height = `${box.scrollHeight}px`; });
  box.addEventListener("blur", commit);
}

/** text as a picture (any language and font), placed so it reads upright the way the page is shown */
function textItem(vp, x, y, text, pt, col) {
  const k = 4; // picture pixels per pdf point
  const lines = text.split("\n");
  const c = document.createElement("canvas");
  const ctx = c.getContext("2d");
  const font = `${pt * k}px "Segoe UI", Roboto, "Noto Sans Gujarati", "Noto Sans", Arial, sans-serif`;
  ctx.font = font;
  const lh = pt * k * 1.3;
  c.width = Math.max(1, Math.ceil(Math.max(...lines.map((l) => ctx.measureText(l).width)) + pt * k * 0.2));
  c.height = Math.ceil(lh * lines.length + pt * k * 0.15);
  ctx.font = font;
  ctx.fillStyle = col;
  ctx.textBaseline = "top";
  lines.forEach((l, i) => ctx.fillText(l, pt * k * 0.05, i * lh + pt * k * 0.08));
  const w = c.width / k, h = c.height / k;
  // the page's "right" and "down" directions in pdf space at this spot
  const t = toPdf(vp, x, y), right = toPdf(vp, x + 10, y), down = toPdf(vp, x, y + 10);
  const a = (Math.atan2(right.y - t.y, right.x - t.x) * 180) / Math.PI;
  const dl = Math.hypot(down.x - t.x, down.y - t.y) || 1;
  const bl = [t.x + ((down.x - t.x) / dl) * h, t.y + ((down.y - t.y) / dl) * h];
  return { type: "text", png: c.toDataURL("image/png"), w, h, a, bl };
}

async function rotateCurrent() {
  const n = current;
  if (deleted.has(n)) return;
  turns.set(n, ((turns.get(n) || 0) + 90) % 360);
  undo.push({ kind: "turn", n });
  await render(n);
  changed();
}
function deleteCurrent() {
  const n = current;
  if (deleted.has(n)) return;
  const left = pdf.numPages - deleted.size;
  if (left <= 1) { toast("A PDF needs at least one page"); return; }
  deleted.add(n);
  pages.get(n).holder.style.display = "none";
  undo.push({ kind: "delete", n });
  changed();
  updateCounter();
}
async function undoLast() {
  const u = undo.pop();
  if (!u) return;
  if (u.kind === "edit") { edits.get(u.n)?.pop(); paint(u.n); }
  else if (u.kind === "turn") { turns.set(u.n, ((turns.get(u.n) || 0) + 270) % 360); await render(u.n); }
  else if (u.kind === "delete") { deleted.delete(u.n); pages.get(u.n).holder.style.display = ""; await render(u.n); }
  changed();
  updateCounter();
}

const hex = (h) => { const n = parseInt(h.slice(1), 16); return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255); };
async function save() {
  if (!dirty()) return;
  const btn = $("save");
  btn.disabled = true;
  btn.textContent = "Saving…";
  try {
    const bytes = await (await fetch(srcUrl)).arrayBuffer();
    let doc;
    try { doc = await PDFDocument.load(bytes); }
    catch (err) {
      // a password-protected PDF can be shown but not written again without breaking it
      if (/encrypt/i.test(String(err?.message ?? err))) throw new Error("this PDF is password-protected, so it can't be changed here");
      throw err;
    }
    const list = doc.getPages();
    for (const [n, items] of edits) {
      const page = list[n - 1];
      if (!page || deleted.has(n)) continue;
      for (const e of items) {
        if (e.type === "pen") {
          const c = hex(e.color);
          if (e.pts.length === 1) page.drawCircle({ x: e.pts[0][0], y: e.pts[0][1], size: e.w / 2, color: c });
          for (let i = 1; i < e.pts.length; i++) {
            page.drawLine({ start: { x: e.pts[i - 1][0], y: e.pts[i - 1][1] }, end: { x: e.pts[i][0], y: e.pts[i][1] }, thickness: e.w, color: c, lineCap: LineCapStyle.Round });
          }
        } else if (e.type === "hl" || e.type === "white") {
          const x = Math.min(e.r[0], e.r[2]), y = Math.min(e.r[1], e.r[3]);
          page.drawRectangle({ x, y, width: Math.abs(e.r[0] - e.r[2]), height: Math.abs(e.r[1] - e.r[3]), color: e.type === "hl" ? rgb(1, 0.87, 0) : rgb(1, 1, 1), opacity: e.type === "hl" ? 0.38 : 1 });
        } else if (e.type === "text") {
          const png = await doc.embedPng(e.png);
          page.drawImage(png, { x: e.bl[0], y: e.bl[1], width: e.w, height: e.h, rotate: degrees(e.a) });
        }
      }
    }
    for (const [n, t] of turns) {
      const page = list[n - 1];
      if (page && t) page.setRotation(degrees(((page.getRotation().angle || 0) + t) % 360));
    }
    [...deleted].sort((a, b) => b - a).forEach((n) => doc.removePage(n - 1));
    const out = await doc.save();
    // base64 in pieces (a big PDF would overflow one call)
    let bin = "";
    for (let i = 0; i < out.length; i += 0x8000) bin += String.fromCharCode.apply(null, out.subarray(i, i + 0x8000));
    // the app uploads it and answers with window.officeSaveResult({ ok }) — until then: "Saving…"
    post({ type: "saved", b64: btoa(bin) });
  } catch (err) {
    btn.textContent = "Save";
    btn.disabled = false;
    post({ type: "error", message: `Couldn't save the PDF: ${String(err?.message ?? err)}` });
  }
}

/** the app's answer after uploading the saved PDF: ok → it opens the new file; not ok → Save can be tried again */
window.officeSaveResult = (r) => {
  const btn = $("save");
  if (r?.ok) { btn.textContent = "Saved"; undo.length = 0; changed(); return; }
  btn.textContent = "Save";
  btn.disabled = !dirty();
  toast("Not saved — try again");
};

// ── the toolbar ─────────────────────────────────────────────────────────────────────────────────────────────────────
let toastTimer = null;
function toast(text) { const t = $("toast"); t.textContent = text; t.classList.add("show"); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 2200); }
function setTool(t) {
  tool = t;
  document.querySelectorAll("[data-tool]").forEach((b) => b.classList.toggle("on", b.dataset.tool === t));
  document.body.classList.toggle("drawing", editing && t !== "hand");
  const tips = { hand: "Scroll and zoom", pen: "Draw with your finger or mouse", hl: "Drag over text to highlight it", text: "Tap where the text should go", white: "Drag over something to cover it with white" };
  toast(tips[t]);
}
function setEditing(on) {
  editing = on;
  document.body.classList.toggle("editing", on);
  $("edit").classList.toggle("hidden", on || !editable);
  setTool(on ? "pen" : "hand");
}
function buildToolbar() {
  const sw = $("swatches");
  COLORS.forEach((c) => {
    const b = document.createElement("button");
    b.className = "sw"; b.style.background = c; b.title = c; b.setAttribute("aria-label", `Colour ${c}`);
    b.onclick = () => { color = c; sw.querySelectorAll(".sw").forEach((x) => x.classList.toggle("on", x === b)); };
    if (c === color) b.classList.add("on");
    sw.appendChild(b);
  });
  document.querySelectorAll("[data-tool]").forEach((b) => (b.onclick = () => setTool(b.dataset.tool)));
  document.querySelectorAll("[data-size]").forEach((b) => (b.onclick = () => {
    size = Number(b.dataset.size);
    document.querySelectorAll("[data-size]").forEach((x) => x.classList.toggle("on", x === b));
  }));
  $("undo").onclick = undoLast;
  $("rotate").onclick = rotateCurrent;
  $("delete").onclick = deleteCurrent;
  $("save").onclick = save;
  $("edit").onclick = () => setEditing(true);
  $("done").onclick = () => setEditing(false);
}
function updateCounter() {
  const visible = [...pages.keys()].filter((n) => !deleted.has(n));
  const i = visible.indexOf(current);
  counter.textContent = `${i < 0 ? 1 : i + 1} / ${visible.length}`;
}

// ── loading ─────────────────────────────────────────────────────────────────────────────────────────────────────────
window.officeLoad = async (o) => {
  if (loaded) return;
  loaded = true;
  srcUrl = o.url;
  editable = !!o.editable;
  if (o.dark) document.documentElement.classList.add("dark");
  buildToolbar();
  $("edit").classList.toggle("hidden", !editable);
  try {
    pdf = await pdfjs.getDocument({ url: o.url }).promise;
    post({ type: "loaded", pages: pdf.numPages });
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const vp = page.getViewport({ scale: 1 });
      const holder = document.createElement("div");
      holder.className = "page";
      holder.dataset.n = String(n);
      holder.style.aspectRatio = `${vp.width} / ${vp.height}`;
      pagesEl.appendChild(holder);
      pages.set(n, { holder, rendered: false });
    }
    // draw a page when it comes near the screen; the page most in view is "current" (Rotate / Delete act on it)
    const ratios = new Map();
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const n = Number(e.target.dataset.n);
        ratios.set(n, e.isIntersecting ? e.intersectionRatio : 0);
        const p = pages.get(n);
        if (e.isIntersecting && !p.rendered) { p.rendered = true; render(n).catch(() => { p.rendered = false; }); }
      }
      let best = current, top = -1;
      ratios.forEach((r, n) => { if (r > top && !deleted.has(n)) { top = r; best = n; } });
      current = best;
      updateCounter();
    }, { rootMargin: "300px 0px", threshold: [0, 0.25, 0.5, 0.75, 1] });
    pages.forEach((p) => io.observe(p.holder));
    updateCounter();
    if (editable && o.startEditing) setEditing(true);
  } catch (err) {
    post({ type: "error", message: String(err?.message ?? err) });
  }
};
window.officeTheme = (o) => document.documentElement.classList.toggle("dark", !!o.dark);
window.addEventListener("message", (ev) => {
  let m; try { m = typeof ev.data === "string" ? JSON.parse(ev.data) : ev.data; } catch { return; }
  if (m?.office === "load") window.officeLoad(m);
  else if (m?.office === "theme") window.officeTheme(m);
  else if (m?.office === "saveResult") window.officeSaveResult(m);
});
// redraw at the new width when the screen turns / the window is resized
// (only when the width changes: the phone keyboard opening changes the height, and an open text box must stay)
let resizeTimer = null;
let lastWidth = window.innerWidth;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(function again() {
    if (window.innerWidth === lastWidth) return;
    if (document.querySelector(".textbox")) { resizeTimer = setTimeout(again, 500); return; }
    lastWidth = window.innerWidth;
    pages.forEach((p, n) => { if (p.rendered && !deleted.has(n)) render(n); });
  }, 250);
});
post({ type: "ready" });
