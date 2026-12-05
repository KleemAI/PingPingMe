// The PDF page of Office (pdf.js to show it, pdf-lib to save changes): view a PDF, and — when the app allows editing —
// draw on it, highlight, cover with white, add text (any language: the text is put in as a picture), rotate or delete
// pages, sign it (draw or type a signature, or a photo of one signed on paper with the paper taken away; keep up to 5
// saved ones, then drag / resize it on any page), then Save.
// The phone shows this page in a WebView, the web in an iframe.
//   app → page:  window.officeLoad({ url, dark, editable, startEditing, tool })   (the page says "ready" first)
//                  tool: "sign" → (only when editable) start in edit mode with the signature sheet open
//                window.officeTheme({ dark })
//                { office: "signImage", image: "data:image/jpeg;base64,…" }  (phone app: the photo asked for with signPhoto)
//   page → app:  { type: "ready" } | { type: "loaded", pages } | { type: "error", message }
//                { type: "dirty", dirty }  (unsaved changes or not)
//                { type: "saved", b64 }    (the new PDF, base64 — the app uploads it and keeps it in place of the old one)
//                { type: "signPhoto", source: "camera" | "library" }  (phone app only — Sign → Photo: the app takes / picks
//                  a photo and answers with signImage; on the web the page uses file inputs itself)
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
    } else if (e.type === "text" || e.type === "sign") {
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
  layoutSigns(n);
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
  else if (u.kind === "sign") { Object.assign(u.e, u.prev); paint(u.n); }
  else if (u.kind === "unsign") { const l = edits.get(u.n) ?? edits.set(u.n, []).get(u.n); l.splice(Math.min(u.i, l.length), 0, u.e); paint(u.n); }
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
        } else if (e.type === "text" || e.type === "sign") {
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

// ── signatures ──────────────────────────────────────────────────────────────────────────────────────────────────────
// A placed signature is an edit like a text picture ({ type: "sign", png, w, h, a, bl } in pdf space), so drawing,
// rotation, redraw-on-resize, Undo and Save treat it the same way. On top of it, while editing, sits a frame (a div in
// the page) to drag it, resize it from the corner (keeping its shape) or remove it.
const SIGN_KEY = "office.signatures";
const SIGN_MAX = 5;
const INKS = ["#111827", "#1d4ed8"];
const FONTS = [
  { style: "normal", family: '"Segoe Script", "Snell Roundhand", "Dancing Script", "Brush Script MT", cursive' },
  { style: "normal", family: '"Lucida Handwriting", "Apple Chancery", "Bradley Hand", "Segoe Print", cursive' },
  { style: "italic", family: '"Brush Script MT", "Savoye LET", "Ink Free", "Segoe Script", cursive' },
];
let ink = INKS[0];
let fontIx = 0;
let selSign = null; // the signature edit that shows its handles

/** a picture edit's axis-aligned box, in overlay pixels */
function signBox(vp, e) {
  const rad = (e.a * Math.PI) / 180, ux = Math.cos(rad), uy = Math.sin(rad), vx = -uy, vy = ux;
  const pts = [[0, 0], [e.w, 0], [0, e.h], [e.w, e.h]].map(([s, t]) => toView(vp, e.bl[0] + ux * s + vx * t, e.bl[1] + uy * s + vy * t));
  const xs = pts.map((q) => q.x), ys = pts.map((q) => q.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/** put (or move) the frames of this page's signatures; frames of signatures no longer there go */
function layoutSigns(n) {
  const p = pages.get(n);
  if (!p?.overlay || !p.vp) return;
  const list = (edits.get(n) ?? []).filter((e) => e.type === "sign");
  p.holder.querySelectorAll(".sig").forEach((el) => { if (!list.includes(el._sign)) el.remove(); });
  const ow = p.overlay.width, oh = p.overlay.height;
  for (const e of list) {
    let el = e._el;
    if (!el || el.parentNode !== p.holder) { el = signFrame(n, e); p.holder.appendChild(el); }
    const b = signBox(p.vp, e);
    // in % of the page, so it stays right while the page is redrawn at another width
    el.style.left = `${(b.x / ow) * 100}%`;
    el.style.top = `${(b.y / oh) * 100}%`;
    el.style.width = `${(b.w / ow) * 100}%`;
    el.style.height = `${(b.h / oh) * 100}%`;
    el.classList.toggle("sel", e === selSign);
  }
}

function selectSign(e) {
  selSign = e;
  document.querySelectorAll(".sig").forEach((el) => el.classList.toggle("sel", el._sign === e));
}

function signFrame(n, e) {
  const el = document.createElement("div");
  el.className = "sig";
  el._sign = e;
  e._el = el;
  const rm = document.createElement("button");
  rm.className = "h rm"; rm.type = "button"; rm.innerHTML = "&times;"; rm.title = "Remove the signature"; rm.setAttribute("aria-label", "Remove the signature");
  const rs = document.createElement("span");
  rs.className = "h rs"; rs.title = "Drag to resize";
  rs.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M21 3 3 21M21 12l-9 9"/></svg>';
  el.append(rm, rs);

  rm.addEventListener("pointerdown", (ev) => ev.stopPropagation());
  rm.addEventListener("click", (ev) => {
    ev.stopPropagation();
    const l = edits.get(n) ?? [];
    const i = l.indexOf(e);
    if (i < 0) return;
    l.splice(i, 1);
    if (selSign === e) selSign = null;
    undo.push({ kind: "unsign", n, e, i });
    paint(n);
    changed();
  });

  // drag (the frame) or resize (the corner handle)
  let drag = null;
  const start = (ev, mode) => {
    if (!editing) return;
    ev.preventDefault();
    ev.stopPropagation();
    selectSign(e);
    const p = pages.get(n);
    if (!p?.vp) return;
    (mode === "move" ? el : rs).setPointerCapture(ev.pointerId);
    const r = p.overlay.getBoundingClientRect();
    const box = signBox(p.vp, e);
    const f = toPdf(p.vp, box.x, box.y);
    drag = { mode, id: ev.pointerId, sx: ev.clientX, sy: ev.clientY, k: p.overlay.width / r.width, box, f, prev: { bl: [...e.bl], w: e.w, h: e.h }, moved: false };
  };
  const move = (ev) => {
    if (!drag || ev.pointerId !== drag.id) return;
    ev.preventDefault();
    const p = pages.get(n);
    if (!p?.vp) return;
    const dx = (ev.clientX - drag.sx) * drag.k, dy = (ev.clientY - drag.sy) * drag.k;
    if (Math.abs(dx) + Math.abs(dy) > 2) drag.moved = true;
    const { prev, box: b } = drag;
    if (drag.mode === "move") {
      // keep at least part of it on the page
      const ow = p.overlay.width, oh = p.overlay.height;
      const cx = Math.max(-b.x - b.w * 0.7, Math.min(ow - b.x - b.w * 0.3, dx));
      const cy = Math.max(-b.y - b.h * 0.7, Math.min(oh - b.y - b.h * 0.3, dy));
      const o = toPdf(p.vp, 0, 0), q = toPdf(p.vp, cx, cy);
      e.bl = [prev.bl[0] + q.x - o.x, prev.bl[1] + q.y - o.y];
    } else {
      // grow / shrink around the frame's top-left corner, same shape
      let s = Math.max((b.w + dx) / b.w, (b.h + dy) / b.h);
      s = Math.max(s, (28 * drag.k) / Math.min(b.w, b.h));
      s = Math.min(s, (p.overlay.width * 1.2) / b.w);
      e.w = prev.w * s; e.h = prev.h * s;
      e.bl = [drag.f.x + (prev.bl[0] - drag.f.x) * s, drag.f.y + (prev.bl[1] - drag.f.y) * s];
    }
    paint(n);
  };
  const end = (ev) => {
    if (!drag || ev.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    if (!d.moved) { Object.assign(e, d.prev); paint(n); return; }
    undo.push({ kind: "sign", n, e, prev: d.prev });
    changed();
  };
  el.addEventListener("pointerdown", (ev) => start(ev, "move"));
  rs.addEventListener("pointerdown", (ev) => start(ev, "resize"));
  for (const t of [el, rs]) {
    t.addEventListener("pointermove", move);
    t.addEventListener("pointerup", end);
    t.addEventListener("pointercancel", end);
  }
  return el;
}

/** put a signature picture on the current page, in the middle of the part you can see */
async function placeSign(png) {
  let n = current;
  if (deleted.has(n)) n = [...pages.keys()].find((k) => !deleted.has(k)) ?? n;
  const p = pages.get(n);
  if (!p) return;
  if (!p.vp) { p.rendered = true; await render(n); }
  if (!p.vp) return;
  const img = imageOf(png);
  if (!img.complete || !img.naturalWidth) await new Promise((ok) => { img.addEventListener("load", ok, { once: true }); img.addEventListener("error", ok, { once: true }); });
  const iw = img.naturalWidth || 300, ih = img.naturalHeight || 100;
  const ow = p.overlay.width, oh = p.overlay.height;
  let wv = ow * 0.38, hv = (wv * ih) / iw;
  if (hv > oh * 0.18) { hv = oh * 0.18; wv = (hv * iw) / ih; }
  // the middle of what is on screen (above the toolbar)
  const r = p.holder.getBoundingClientRect();
  const barTop = editing ? $("bar").getBoundingClientRect().top : window.innerHeight;
  const top = Math.max(r.top, 0), bottom = Math.min(r.bottom, barTop || window.innerHeight);
  const k = ow / r.width;
  const cx = ow / 2;
  let cy = (bottom > top ? (top + bottom) / 2 - r.top : r.height / 2) * k;
  cy = Math.max(hv / 2, Math.min(oh - hv / 2, cy));
  const x = cx - wv / 2, y = cy - hv / 2;
  // like text: upright the way the page is shown
  const t = toPdf(p.vp, x, y), right = toPdf(p.vp, x + 10, y), down = toPdf(p.vp, x, y + 10);
  const a = (Math.atan2(right.y - t.y, right.x - t.x) * 180) / Math.PI;
  const dl = Math.hypot(down.x - t.x, down.y - t.y) || 1;
  const w = wv / p.vp.scale, h = hv / p.vp.scale;
  const e = { type: "sign", png, w, h, a, bl: [t.x + ((down.x - t.x) / dl) * h, t.y + ((down.y - t.y) / dl) * h] };
  selSign = e;
  add(n, e);
  toast("Drag the signature where it goes");
}

/** the picture without its empty edges (a little margin kept) */
function trimmed(c) {
  const ctx = c.getContext("2d");
  const { width: W, height: H } = c;
  const d = ctx.getImageData(0, 0, W, H).data;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (d[(y * W + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 < 0) return null;
  const pad = 4;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(W - 1, x1 + pad); y1 = Math.min(H - 1, y1 + pad);
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  const s = Math.min(1, 1200 / w, 500 / h); // not bigger than needed
  const out = document.createElement("canvas");
  out.width = Math.max(1, Math.round(w * s)); out.height = Math.max(1, Math.round(h * s));
  const o = out.getContext("2d");
  o.imageSmoothingQuality = "high";
  o.drawImage(c, x0, y0, w, h, 0, 0, out.width, out.height);
  return out.toDataURL("image/png");
}

// <sigphoto> — a photo of a signature on paper → the ink alone on a transparent background.
// Plain functions on RGBA arrays (no DOM, no libraries), so they also run headless (a node self-test cuts this part out).
/** Step 1 (once per photo): brightness, the paper's own brightness around every point (shadows and uneven light
 *  included) and a good default cut between paper and ink. */
function sigPrepare(rgba, w, h) {
  const n = w * h;
  const L = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) L[i] = 0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2];
  const r = Math.max(6, Math.round(Math.min(w, h) / 16));
  const W1 = w + 1;
  const S = new Float64Array(W1 * (h + 1)), C = new Uint32Array(W1 * (h + 1));
  // the mean of the pixels at least as bright as floor[i] in a (2r+1)² box around every pixel (summed-area tables)
  const boxMean = (floor, fallback) => {
    for (let y = 0; y < h; y++) {
      let rs = 0, rc = 0;
      const row = (y + 1) * W1, prev = y * W1, yw = y * w;
      for (let x = 0; x < w; x++) {
        const i = yw + x, v = L[i];
        if (!floor || v >= floor[i]) { rs += v; rc++; }
        S[row + x + 1] = S[prev + x + 1] + rs;
        C[row + x + 1] = C[prev + x + 1] + rc;
      }
    }
    const out = new Float32Array(n);
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - r) * W1, y1 = (Math.min(h - 1, y + r) + 1) * W1, yw = y * w;
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - r), x1 = Math.min(w - 1, x + r) + 1;
        const c = C[y1 + x1] - C[y1 + x0] - C[y0 + x1] + C[y0 + x0];
        out[yw + x] = c ? (S[y1 + x1] - S[y1 + x0] - S[y0 + x1] + S[y0 + x0]) / c : fallback[yw + x];
      }
    }
    return out;
  };
  // the plain local mean → again without the dark (ink) pixels → once more with a cut from the paper's own noise
  const m1 = boxMean(null, L);
  const f = new Float32Array(n);
  for (let i = 0; i < n; i++) f[i] = m1[i] - 6;
  const m2 = boxMean(f, m1);
  const step = Math.max(1, Math.floor(n / 60000));
  const dev = [];
  for (let i = 0; i < n; i += step) dev.push(Math.abs(m2[i] - L[i]));
  dev.sort((a, b) => a - b);
  const sigma = Math.max(1, dev[dev.length >> 1] * 1.4826); // robust (median) noise of the paper
  const k = Math.max(6, 3 * sigma);
  for (let i = 0; i < n; i++) f[i] = m2[i] - k;
  const bg = boxMean(f, m2);
  const D = new Float32Array(n); // how much darker than the paper around it
  const hist = new Float64Array(256);
  for (let i = 0; i < n; i++) { const d = bg[i] - L[i]; D[i] = d; hist[d <= 0 ? 0 : d >= 255 ? 255 : Math.round(d)]++; }
  // Otsu on (paper − brightness): where paper ends and ink starts
  let total = 0, sum = 0;
  for (let t = 0; t < 256; t++) { total += hist[t]; sum += t * hist[t]; }
  let wB = 0, sB = 0, best = -1, otsu = 0;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue;
    const wF = total - wB; if (!wF) break;
    sB += t * hist[t];
    const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) * (mB - mF);
    if (v > best) { best = v; otsu = t; }
  }
  const cut = Math.max(otsu * 0.6, 3.5 * sigma + 4, 10);
  // the paper's colour (to take its tint out of the ink's colour)
  let pr = 0, pg = 0, pb = 0, pc = 0;
  for (let i = 0; i < n; i += step) if (D[i] < sigma * 2) { pr += rgba[i * 4]; pg += rgba[i * 4 + 1]; pb += rgba[i * 4 + 2]; pc++; }
  const paper = pc ? [pr / pc, pg / pc, pb / pc] : [255, 255, 255];
  return { w, h, rgba, D, cut, sigma, paper };
}

/** Step 2 (every slider move): the ink as RGBA with soft edges, cut to its own size (plus a small margin).
 *  strength 0–100 (50 = the automatic cut; more = cleaner), color "original" | "black" | "blue". */
function sigRender(p, strength = 50, color = "original") {
  const { w, h, rgba, D, paper } = p;
  const n = w * h;
  const thr = p.cut * Math.pow(2, (strength - 50) / 40);
  const soft = Math.max(6, p.cut * 0.8);
  const A = new Float32Array(n);
  for (let i = 0; i < n; i++) { const a = (D[i] - thr) / soft; A[i] = a <= 0 ? 0 : a >= 1 ? 1 : a; }
  // specks: tiny or faint islands (8-connected) go
  const minArea = Math.max(6, Math.round(n / 60000));
  const lab = new Uint8Array(n);
  const stack = new Int32Array(n);
  const members = new Int32Array(n);
  for (let s = 0; s < n; s++) {
    if (A[s] === 0 || lab[s]) continue;
    let sp = 0, cnt = 0, peak = 0;
    stack[sp++] = s; lab[s] = 1;
    while (sp) {
      const i = stack[--sp];
      members[cnt++] = i; if (A[i] > peak) peak = A[i];
      const x = i % w, y = (i - x) / w;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy; if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx; if (xx < 0 || xx >= w) continue;
          const j = yy * w + xx;
          if (A[j] > 0 && !lab[j]) { lab[j] = 1; stack[sp++] = j; }
        }
      }
    }
    if (cnt < minArea || peak < 0.5) for (let k = 0; k < cnt; k++) A[members[k]] = 0;
  }
  // how much ink, where, and its colour
  let x0 = w, y0 = h, x1 = -1, y1 = -1, ink = 0, r = 0, g = 0, b = 0, rc = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, a = A[i];
    if (a < 0.06) { A[i] = 0; continue; } // a light floor: no faint haze left on the paper
    ink += a;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    if (a > 0.9) { r += rgba[i * 4]; g += rgba[i * 4 + 1]; b += rgba[i * 4 + 2]; rc++; }
  }
  const frac = ink / n;
  if (x1 < 0 || ink < Math.max(40, n * 0.0004) || frac > 0.35) return { found: false, frac, alpha: A };
  let col;
  if (color === "black") col = [0x11, 0x18, 0x27];
  else if (color === "blue") col = [0x1d, 0x4e, 0xd8];
  else { // the ink's own: the paper's tint taken out, a bit darker and richer
    const c = rc ? [r / rc, g / rc, b / rc] : [17, 24, 39];
    const wb = c.map((v, k) => Math.min(255, (v / Math.max(40, paper[k])) * 255));
    const avg = (wb[0] + wb[1] + wb[2]) / 3;
    col = wb.map((v) => Math.max(0, Math.min(255, (avg + (v - avg) * 1.6) * 0.62)));
    const lum = 0.299 * col[0] + 0.587 * col[1] + 0.114 * col[2];
    col = col.map((v) => Math.round(lum > 70 ? (v * 70) / lum : v)); // pencil / light ink: dark enough to read
  }
  const m = Math.max(4, Math.round(Math.min(w, h) / 100));
  x0 = Math.max(0, x0 - m); y0 = Math.max(0, y0 - m); x1 = Math.min(w - 1, x1 + m); y1 = Math.min(h - 1, y1 + m);
  const ow = x1 - x0 + 1, oh = y1 - y0 + 1;
  const out = new Uint8ClampedArray(ow * oh * 4);
  for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) {
    const a = A[(y + y0) * w + x + x0];
    if (!a) continue;
    const o = (y * ow + x) * 4;
    out[o] = col[0]; out[o + 1] = col[1]; out[o + 2] = col[2]; out[o + 3] = Math.round(a * 255);
  }
  return { found: true, frac, w: ow, h: oh, data: out, alpha: A, color: col };
}
// </sigphoto>

// saved signatures (kept on this device / in this browser)
function savedSigns() { try { const v = JSON.parse(localStorage.getItem(SIGN_KEY) || "[]"); return Array.isArray(v) ? v.filter((x) => typeof x === "string") : []; } catch { return []; } }
function storeSigns(list) { try { localStorage.setItem(SIGN_KEY, JSON.stringify(list.slice(0, SIGN_MAX))); } catch { /* full or not allowed */ } }
function keepSign(png) { storeSigns([png, ...savedSigns().filter((x) => x !== png)]); }

// the drawing pad
const strokes = []; // points in css pixels of the pad
let padStroke = null;
function padRedraw() {
  const c = $("signPad");
  const ctx = c.getContext("2d");
  const k = c.width / (c.clientWidth || 1);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.setTransform(k, 0, 0, k, 0, 0);
  ctx.strokeStyle = ink; ctx.fillStyle = ink; ctx.lineWidth = 2.8; ctx.lineCap = "round"; ctx.lineJoin = "round";
  for (const s of strokes) {
    if (s.length === 1) { ctx.beginPath(); ctx.arc(s[0][0], s[0][1], 1.6, 0, Math.PI * 2); ctx.fill(); continue; }
    // smooth: curves through the middles of the points
    ctx.beginPath();
    ctx.moveTo(s[0][0], s[0][1]);
    for (let i = 1; i < s.length - 1; i++) ctx.quadraticCurveTo(s[i][0], s[i][1], (s[i][0] + s[i + 1][0]) / 2, (s[i][1] + s[i + 1][1]) / 2);
    ctx.lineTo(s[s.length - 1][0], s[s.length - 1][1]);
    ctx.stroke();
  }
  $("signUseDraw").disabled = strokes.length === 0;
  $("signPh")?.classList.toggle("gone", strokes.length > 0);
}
function padSize() {
  const c = $("signPad");
  const ratio = Math.min(window.devicePixelRatio || 1, 3);
  const w = Math.round(c.clientWidth * ratio), h = Math.round(c.clientHeight * ratio);
  if (w && h && (c.width !== w || c.height !== h)) { c.width = w; c.height = h; }
  padRedraw();
}

const fontOf = (i, px) => `${FONTS[i].style === "italic" ? "italic " : ""}${px}px ${FONTS[i].family}`;
function typedPng() {
  const name = $("signName").value.trim();
  if (!name) return null;
  const c = document.createElement("canvas");
  const ctx = c.getContext("2d");
  const px = 110;
  ctx.font = fontOf(fontIx, px);
  c.width = Math.ceil(ctx.measureText(name).width + px);
  c.height = Math.ceil(px * 1.8);
  ctx.font = fontOf(fontIx, px);
  ctx.fillStyle = ink;
  ctx.textBaseline = "middle";
  ctx.fillText(name, px / 2, c.height / 2);
  return trimmed(c);
}
function renderFonts() {
  const name = $("signName").value.trim();
  $("signFonts").replaceChildren(...FONTS.map((f, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `font${i === fontIx ? " on" : ""}`;
    b.setAttribute("role", "radio"); b.setAttribute("aria-checked", String(i === fontIx));
    b.style.fontFamily = f.family; b.style.fontStyle = f.style; b.style.color = ink;
    b.textContent = name || "Your name";
    b.onclick = () => { fontIx = i; renderFonts(); };
    return b;
  }));
  $("signUseType").disabled = !name;
}
function renderInks() {
  document.querySelectorAll("#signSheet .inks:not(#signPhotoInks)").forEach((row) => {
    row.replaceChildren(...INKS.map((c) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `ink${c === ink ? " on" : ""}`;
      b.title = c === INKS[0] ? "Black ink" : "Blue ink";
      b.setAttribute("aria-pressed", String(c === ink));
      const dot = document.createElement("i");
      dot.style.background = c;
      b.append(dot, c === INKS[0] ? "Black" : "Blue");
      b.onclick = () => { ink = c; renderInks(); padRedraw(); renderFonts(); };
      return b;
    }));
  });
}
function renderSaved() {
  const list = savedSigns();
  $("signNone").classList.toggle("hidden", list.length > 0);
  $("signSaved").replaceChildren(...list.map((png) => {
    const d = document.createElement("div");
    d.className = "saved"; d.title = "Use this signature"; d.setAttribute("role", "button");
    const img = document.createElement("img");
    img.src = png; img.alt = "Saved signature";
    const del = document.createElement("button");
    del.type = "button"; del.className = "del"; del.innerHTML = "&times;"; del.title = "Delete this saved signature"; del.setAttribute("aria-label", del.title);
    del.onclick = (ev) => { ev.stopPropagation(); storeSigns(savedSigns().filter((x) => x !== png)); renderSaved(); };
    d.onclick = () => useSign(png);
    d.append(img, del);
    return d;
  }));
}
// the photo tab: a signature on paper, photographed → the paper taken away (sigPrepare / sigRender above)
const PHOTO_MAX = 1200; // work size (long side): sharp enough, quick on phones
const PHOTO_COLORS = [["original", "Original"], ["black", "Black", "#111827"], ["blue", "Blue", "#1d4ed8"]];
let photoPrep = null;
let photoColor = "original";
let photoInk = "#334155"; // the ink's own colour, for the "Original" dot
let photoTimer = 0;
let photoJob = 0;
function photoView(edit) {
  $("signPhotoPick").classList.toggle("hidden", edit);
  $("signPhotoEdit").classList.toggle("hidden", !edit);
}
function photoMsg(html) {
  const m = $("signPhotoMsg");
  m.classList.toggle("hidden", !html);
  m.innerHTML = html || "";
}
function renderPhotoInks() {
  $("signPhotoInks").replaceChildren(...PHOTO_COLORS.map(([id, name, hex]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `ink${id === photoColor ? " on" : ""}`;
    b.title = id === "original" ? "The ink's own colour" : `${name} ink`;
    b.setAttribute("aria-pressed", String(id === photoColor));
    const dot = document.createElement("i");
    dot.style.background = hex || photoInk;
    b.append(dot, name);
    b.onclick = () => { photoColor = id; renderPhotoInks(); renderPhoto(); };
    return b;
  }));
}
function renderPhoto() {
  if (!photoPrep) return;
  const r = sigRender(photoPrep, Number($("signClean").value), photoColor);
  const cv = $("signPhotoCv");
  if (!r.found) {
    cv.width = 1; cv.height = 1; cv.getContext("2d").clearRect(0, 0, 1, 1);
    photoMsg("<b>Couldn't find a signature</b><span>Try a photo on plain white paper, in good light — or move the Clean-up slider.</span>");
    $("signUsePhoto").disabled = true;
    return;
  }
  if (photoColor === "original") {
    const hex = `rgb(${r.color.join(",")})`;
    if (hex !== photoInk) { photoInk = hex; renderPhotoInks(); }
  }
  cv.width = r.w; cv.height = r.h;
  cv.getContext("2d").putImageData(new ImageData(r.data, r.w, r.h), 0, 0);
  photoMsg("");
  $("signUsePhoto").disabled = false;
}
/** a photo (object URL or data URL) → ready to clean up */
async function photoLoad(src) {
  const job = ++photoJob;
  photoPrep = null;
  photoView(true);
  $("signUsePhoto").disabled = true;
  photoMsg('<div class="spin"></div><span>Finding your signature…</span>');
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    if (job !== photoJob) return;
    const s = Math.min(1, PHOTO_MAX / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * s)), h = Math.max(1, Math.round(img.naturalHeight * s));
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    await new Promise((r) => setTimeout(r, 30)); // let "Finding your signature…" show first
    if (job !== photoJob) return;
    photoPrep = sigPrepare(data, w, h);
    $("signClean").value = "50"; // 50 = the cut found for this photo
    photoInk = "#334155";
    renderPhotoInks();
    renderPhoto();
  } catch {
    if (job !== photoJob) return;
    photoMsg("<b>Couldn't open that photo</b><span>Try another one (a JPEG or PNG).</span>");
  } finally {
    if (src.startsWith("blob:")) URL.revokeObjectURL(src);
  }
}
function photoReset() {
  photoJob++;
  photoPrep = null;
  photoMsg("");
  photoView(false);
}
function buildPhotoTab() {
  const app = !!window.ReactNativeWebView;
  for (const [label, input, source] of [["signTake", "signTakeIn", "camera"], ["signChoose", "signChooseIn", "library"]]) {
    if (app) {
      // the phone app picks the photo itself (camera / photos) and answers with { office: "signImage", image }
      $(input).remove();
      $(label).setAttribute("role", "button");
      $(label).tabIndex = 0;
      $(label).onclick = () => post({ type: "signPhoto", source });
      $(label).onkeydown = (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); post({ type: "signPhoto", source }); } };
    } else {
      $(input).addEventListener("change", (ev) => {
        const f = ev.target.files?.[0];
        ev.target.value = ""; // the same photo can be picked again
        if (f) photoLoad(URL.createObjectURL(f));
      });
    }
  }
  $("signClean").addEventListener("input", () => { clearTimeout(photoTimer); photoTimer = setTimeout(renderPhoto, 60); });
  $("signPhotoAgain").onclick = photoReset;
  $("signUsePhoto").onclick = () => {
    if (!photoPrep) return;
    const png = trimmed($("signPhotoCv"));
    if (!png) return;
    photoReset();
    useSign(png);
  };
  renderPhotoInks();
}
function signTab(t) {
  document.querySelectorAll("[data-stab]").forEach((b) => b.classList.toggle("on", b.dataset.stab === t));
  document.querySelectorAll("[data-spane]").forEach((p) => p.classList.toggle("hidden", p.dataset.spane !== t));
  if (t === "draw") requestAnimationFrame(padSize);
  if (t === "type") { renderFonts(); setTimeout(() => $("signName").focus(), 0); }
  if (t === "saved") renderSaved();
}
function openSign() {
  if (!editable) return;
  if (!editing) setEditing(true);
  $("signSheet").classList.remove("hidden");
  renderInks();
  signTab(savedSigns().length ? "saved" : "draw");
}
function closeSign() { $("signSheet").classList.add("hidden"); }
function useSign(png) {
  if (!png) return;
  keepSign(png);
  closeSign();
  placeSign(png).catch((err) => post({ type: "error", message: `Couldn't add the signature: ${String(err?.message ?? err)}` }));
}

function buildSignSheet() {
  const sheet = $("signSheet");
  $("signClose").onclick = closeSign;
  sheet.addEventListener("pointerdown", (ev) => { if (ev.target === sheet) closeSign(); });
  document.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && !sheet.classList.contains("hidden")) closeSign(); });
  document.querySelectorAll("[data-stab]").forEach((b) => (b.onclick = () => signTab(b.dataset.stab)));
  const pad = $("signPad");
  const at = (ev) => { const r = pad.getBoundingClientRect(); return [ev.clientX - r.left, ev.clientY - r.top]; };
  pad.addEventListener("pointerdown", (ev) => {
    ev.preventDefault();
    pad.setPointerCapture(ev.pointerId);
    padStroke = [at(ev)];
    strokes.push(padStroke);
    padRedraw();
  });
  pad.addEventListener("pointermove", (ev) => {
    if (!padStroke) return;
    ev.preventDefault();
    const evs = ev.getCoalescedEvents ? ev.getCoalescedEvents() : [];
    for (const c of evs.length ? evs : [ev]) {
      const q = at(c), last = padStroke[padStroke.length - 1];
      if (Math.hypot(q[0] - last[0], q[1] - last[1]) >= 1.5) padStroke.push(q);
    }
    padRedraw();
  });
  const end = () => { padStroke = null; };
  pad.addEventListener("pointerup", end);
  pad.addEventListener("pointercancel", end);
  $("signClear").onclick = () => { strokes.length = 0; padRedraw(); };
  $("signUseDraw").onclick = () => {
    if (!strokes.length) return;
    padSize();
    const png = trimmed(pad);
    if (!png) return;
    strokes.length = 0;
    padRedraw();
    useSign(png);
  };
  $("signName").addEventListener("input", renderFonts);
  $("signName").addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); useSign(typedPng()); } });
  $("signUseType").onclick = () => useSign(typedPng());
  buildPhotoTab();
  window.addEventListener("resize", () => { if (!sheet.classList.contains("hidden")) padSize(); });
  // tapping anywhere else hides the handles
  document.addEventListener("pointerdown", (ev) => { if (selSign && !ev.target.closest?.(".sig")) selectSign(null); });
}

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
  $("sign").onclick = openSign;
  buildSignSheet();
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
    if (editable && (o.startEditing || o.tool === "sign")) setEditing(true);
    if (editable && o.tool === "sign") { setTool("hand"); openSign(); }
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
  else if (m?.office === "signImage" && typeof m.image === "string" && m.image.startsWith("data:image/")) {
    if (!editable) return;
    if ($("signSheet").classList.contains("hidden")) openSign();
    signTab("photo");
    photoLoad(m.image);
  }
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
