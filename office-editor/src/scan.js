// The Scanner page: photos of paper pages → page edges found automatically → corners adjusted → straightened → a filter
// → several pages → one PDF (pdf-lib). The phone shows this page in a WebView (and takes the photos with its own camera),
// the web in an iframe (live camera through getUserMedia, or file pickers).
//   app → page:  window.officeLoad({ dark, native })            (the page says "ready" first)
//                window.officeTheme({ dark })
//                message { office: "images", images: [dataUrl…] }      (photos the phone took / picked)
//                message { office: "saveResult", ok, message? }
//                message { office: "recent", items: [{ id, title, updatedAt }] }   (newest Office PDFs, for "Recent scans")
//   page → app:  { type: "ready" }
//                { type: "pick", source: "camera" | "library" }        (native only: the phone opens its camera / gallery)
//                { type: "dirty", dirty }                              (pages not saved yet)
//                { type: "scanned", b64, pages, title }                (the finished PDF, base64)
//                { type: "error", message }
//                { type: "open", id }                                  (a recent scan was tapped)
//                { type: "sign" }                                      ("Sign a PDF" was tapped)
import { PDFDocument } from "pdf-lib";

const post = (m) => {
  const s = JSON.stringify(m);
  if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(s);
  else if (window.parent !== window) window.parent.postMessage(s, "*");
};
const $ = (id) => document.getElementById(id);

const MAX_SRC = 2000; // photos are kept at most this big (long side)
const MAX_OUT = 2200; // straightened pages at most this big
const DETECT = 400; // edge detection works on a copy this big
const JPEG_SRC = 0.9;
const JPEG_OUT = 0.85;

let native = false;
let loaded = false;
/** @type {{ id:number, src:Blob, w:number, h:number, quad:number[][], filter:string, final:Blob, fw:number, fh:number, thumb:string }[]} */
let pages = [];
let nextId = 1;
let savedState = true; // nothing unsaved
let saving = false;
let titleEdited = false;

// ── small helpers ───────────────────────────────────────────────────────────────────────────────────────────────────
const errText = (e) => String(e?.message ?? e ?? "Something went wrong");
function fail(prefix, e) {
  const message = `${prefix}${prefix ? ": " : ""}${errText(e)}`;
  console.error(message, e);
  toast(prefix || message);
  post({ type: "error", message });
}
const pad = (n) => String(n).padStart(2, "0");
function defaultTitle() {
  const d = new Date();
  return `Scan ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}.${pad(d.getMinutes())}`;
}
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
function toBlob(canvas, quality) {
  return new Promise((resolve, reject) => {
    if (canvas.toBlob) canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't make the picture"))), "image/jpeg", quality);
    else fetch(canvas.toDataURL("image/jpeg", quality)).then((r) => r.blob()).then(resolve, reject);
  });
}
/** decode a Blob / data URL into an <img> (EXIF orientation is applied by the browser) */
function loadImage(src) {
  return new Promise((resolve, reject) => {
    const url = typeof src === "string" ? src : URL.createObjectURL(src);
    const img = new Image();
    img.decoding = "async";
    img.onload = () => { if (url !== src) URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { if (url !== src) URL.revokeObjectURL(url); reject(new Error("That picture couldn't be opened")); };
    img.src = url;
  });
}
const ctx2d = (c, opts) => c.getContext("2d", opts);

let toastTimer = null;
let toastAction = null;
function toast(text, actLabel, act) {
  $("toastText").textContent = text;
  const b = $("toastAct");
  toastAction = act || null;
  b.classList.toggle("hidden", !act);
  $("toast").classList.toggle("has-act", !!act);
  if (act) b.textContent = actLabel;
  $("toast").classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $("toast").classList.remove("show"); toastAction = null; }, act ? 4500 : 2400);
}
$("toastAct").addEventListener("click", () => { const a = toastAction; toastAction = null; $("toast").classList.remove("show"); a?.(); });

/** the "working" card; `frac` (0…1) shows a progress bar */
function busy(text, frac) {
  $("busy").classList.toggle("hidden", !text);
  if (text) $("busyText").textContent = text;
  const hasBar = text && typeof frac === "number";
  $("busyBarWrap").classList.toggle("hidden", !hasBar);
  if (hasBar) $("busyBar").style.width = `${Math.round(clamp(frac, 0, 1) * 100)}%`;
}
/** the "saved" card with an animated check */
let doneTimer = null;
function showDone(text, sub) {
  const d = $("done");
  $("doneText").textContent = text;
  $("doneSub").textContent = sub || "";
  d.classList.add("hidden");
  void d.offsetWidth; // restart the animation
  d.classList.remove("hidden");
  clearTimeout(doneTimer);
  doneTimer = setTimeout(() => d.classList.add("hidden"), 2200);
}
function saveBtn(label, disabled) {
  $("saveLabel").textContent = label;
  $("save").disabled = disabled;
}

function setView(v) {
  document.body.dataset.view = v;
  if (v !== "camera") stopCamera();
  if ((v === "pages" || v === "start") && !editing && pending.length) takeImages(pending.splice(0));
}
const homeView = () => setView(pages.length ? "pages" : "start");

function changed() {
  savedState = pages.length === 0;
  post({ type: "dirty", dirty: !savedState });
  if (!saving) saveBtn("Save PDF", pages.length === 0);
}

// ── reusable canvases (phones run out of memory fast with big pictures) ──────────────────────────────────────────────
const srcCanvas = document.createElement("canvas"); // the photo being edited
const tmpCanvas = document.createElement("canvas"); // for rotating
const warpCanvas = document.createElement("canvas"); // the straightened page
const smallCanvas = document.createElement("canvas"); // edge detection
const thumbCanvas = document.createElement("canvas");
let srcCanvasW = 0, srcCanvasH = 0;

/** draw a picture / video frame into srcCanvas, at most MAX_SRC on its long side */
function intoSrc(drawable, w, h) {
  const k = Math.min(1, MAX_SRC / Math.max(w, h));
  const W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k));
  srcCanvas.width = W; srcCanvas.height = H;
  const c = ctx2d(srcCanvas);
  c.imageSmoothingEnabled = true; c.imageSmoothingQuality = "high";
  c.drawImage(drawable, 0, 0, W, H);
  srcCanvasW = W; srcCanvasH = H;
}

// ── automatic edge detection (plain JS: blur → Sobel → Canny → contours → convex hull → best quadrilateral) ───────────
function detectQuad(drawable, w, h) {
  try {
    const k = Math.min(1, DETECT / Math.max(w, h));
    const sw = Math.max(8, Math.round(w * k)), sh = Math.max(8, Math.round(h * k));
    smallCanvas.width = sw; smallCanvas.height = sh;
    const sc = ctx2d(smallCanvas, { willReadFrequently: true });
    sc.drawImage(drawable, 0, 0, sw, sh);
    const q = findQuad(sc.getImageData(0, 0, sw, sh).data, sw, sh);
    if (!q) return null;
    return q.map(([x, y]) => [clamp(x / k, 0, w), clamp(y / k, 0, h)]);
  } catch (e) {
    console.warn("edge detection failed", e);
    return null;
  }
}
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

function blurInto(src, dst, w, h, tmp) {
  // separable [1 4 6 4 1] / 16
  for (let y = 0; y < h; y++) {
    const r = y * w;
    for (let x = 0; x < w; x++) {
      const a = src[r + Math.max(x - 2, 0)], b = src[r + Math.max(x - 1, 0)], c = src[r + x], d = src[r + Math.min(x + 1, w - 1)], e = src[r + Math.min(x + 2, w - 1)];
      tmp[r + x] = (a + 4 * b + 6 * c + 4 * d + e) / 16;
    }
  }
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(y - 2, 0) * w, y1 = Math.max(y - 1, 0) * w, y2 = y * w, y3 = Math.min(y + 1, h - 1) * w, y4 = Math.min(y + 2, h - 1) * w;
    for (let x = 0; x < w; x++) dst[y2 + x] = (tmp[y0 + x] + 4 * tmp[y1 + x] + 6 * tmp[y2 + x] + 4 * tmp[y3 + x] + tmp[y4 + x]) / 16;
  }
}

function findQuad(rgba, w, h) {
  const N = w * h;
  const gray = new Float32Array(N), tmp = new Float32Array(N), blur = new Float32Array(N);
  for (let i = 0, j = 0; i < N; i++, j += 4) gray[i] = 0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2];
  blurInto(gray, blur, w, h, tmp);
  blurInto(blur, gray, w, h, tmp); // twice: text and paper grain fade, page edges stay
  const g = gray;

  // Sobel
  const mag = new Float32Array(N), dir = new Uint8Array(N);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = -g[i - w - 1] - 2 * g[i - 1] - g[i + w - 1] + g[i - w + 1] + 2 * g[i + 1] + g[i + w + 1];
      const gy = -g[i - w - 1] - 2 * g[i - w] - g[i - w + 1] + g[i + w - 1] + 2 * g[i + w] + g[i + w + 1];
      mag[i] = Math.hypot(gx, gy);
      let a = (Math.atan2(gy, gx) * 180) / Math.PI;
      if (a < 0) a += 180;
      dir[i] = a < 22.5 || a >= 157.5 ? 0 : a < 67.5 ? 1 : a < 112.5 ? 2 : 3;
    }
  }
  // non-maximum suppression
  const nms = tmp; nms.fill(0);
  const vals = [];
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x, m = mag[i];
      if (m < 4) continue;
      let a, b;
      switch (dir[i]) {
        case 0: a = mag[i - 1]; b = mag[i + 1]; break;
        case 1: a = mag[i - w - 1]; b = mag[i + w + 1]; break;
        case 2: a = mag[i - w]; b = mag[i + w]; break;
        default: a = mag[i - w + 1]; b = mag[i + w - 1];
      }
      if (m >= a && m >= b) { nms[i] = m; vals.push(m); }
    }
  }
  if (vals.length < 50) return null;
  vals.sort((a, b) => a - b);
  const high = Math.max(18, vals[Math.floor(vals.length * 0.8)]);
  const low = high * 0.45;
  // hysteresis
  const edge = new Uint8Array(N);
  const stack = new Int32Array(N);
  let sp = 0;
  for (let i = 0; i < N; i++) {
    if (nms[i] >= high && !edge[i]) {
      edge[i] = 1; stack[sp++] = i;
      while (sp) {
        const p = stack[--sp], px = p % w;
        for (let dy = -w; dy <= w; dy += w) {
          for (let dx = -1; dx <= 1; dx++) {
            if (px + dx < 0 || px + dx >= w) continue;
            const q = p + dy + dx;
            if (q < 0 || q >= N || edge[q] || nms[q] < low) continue;
            edge[q] = 1; stack[sp++] = q;
          }
        }
      }
    }
  }
  const e1 = dilate(edge, w, h); // for measuring how well a side lies on an edge
  const e2 = dilate(e1, w, h); // for joining broken edges into one contour

  // connected contours → convex hull → the biggest quadrilateral inside it → score
  const seen = new Uint8Array(N);
  const pts = new Int32Array(N);
  let best = null, bestScore = 0;
  for (let s = 0; s < N; s++) {
    if (!e2[s] || seen[s]) continue;
    let n = 0, minX = w, maxX = 0, minY = h, maxY = 0;
    seen[s] = 1; stack[0] = s; sp = 1;
    while (sp) {
      const p = stack[--sp], px = p % w, py = (p - px) / w;
      pts[n++] = p;
      if (px < minX) minX = px; if (px > maxX) maxX = px; if (py < minY) minY = py; if (py > maxY) maxY = py;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = py + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = px + dx;
          if (xx < 0 || xx >= w) continue;
          const q = yy * w + xx;
          if (!e2[q] || seen[q]) continue;
          seen[q] = 1; stack[sp++] = q;
        }
      }
    }
    if (maxX - minX < w * 0.25 || maxY - minY < h * 0.25) continue;
    // only the outermost points of each row matter for the hull
    const rowMin = new Int32Array(h).fill(w), rowMax = new Int32Array(h).fill(-1);
    for (let i = 0; i < n; i++) { const p = pts[i], x = p % w, y = (p - x) / w; if (x < rowMin[y]) rowMin[y] = x; if (x > rowMax[y]) rowMax[y] = x; }
    const cand = [];
    for (let y = 0; y < h; y++) if (rowMax[y] >= 0) { cand.push([rowMin[y], y]); if (rowMax[y] !== rowMin[y]) cand.push([rowMax[y], y]); }
    let hull = convexHull(cand);
    if (hull.length < 4) continue;
    if (hull.length > 120) { const step = hull.length / 120; hull = Array.from({ length: 120 }, (_, i) => hull[Math.floor(i * step)]); }
    let quad = maxQuad(hull);
    if (!quad) continue;
    // the contour was grown by 2 px — pull the corners back in a little
    const cx = (quad[0][0] + quad[1][0] + quad[2][0] + quad[3][0]) / 4, cy = (quad[0][1] + quad[1][1] + quad[2][1] + quad[3][1]) / 4;
    quad = quad.map(([x, y]) => { const d = Math.hypot(x - cx, y - cy) || 1; return [x + ((cx - x) / d) * 1.5, y + ((cy - y) / d) * 1.5]; });
    const area = polyArea(quad) / N;
    if (area < 0.12) continue;
    if (!anglesOk(quad)) continue;
    let minSup = 1, sumSup = 0;
    for (let i = 0; i < 4; i++) { const sup = support(e1, w, h, quad[i], quad[(i + 1) % 4]); minSup = Math.min(minSup, sup); sumSup += sup; }
    if (minSup < 0.45) continue;
    const score = (sumSup / 4) * (0.6 + minSup * 0.4) * Math.sqrt(area);
    if (score > bestScore) { bestScore = score; best = quad; }
  }
  return best ? sortQuad(best) : null;
}

function dilate(src, w, h) {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!src[y * w + x]) continue;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) { const xx = x + dx; if (xx >= 0 && xx < w) out[yy * w + xx] = 1; }
      }
    }
  }
  return out;
}

function convexHull(points) {
  const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
  const upper = [];
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
  upper.pop(); lower.pop();
  return lower.concat(upper);
}

const tri = (a, b, c) => Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
/** the biggest-area quadrilateral whose corners are points of a convex polygon */
function maxQuad(hull) {
  const n = hull.length;
  let best = 0, res = null;
  for (let i = 0; i < n; i++) {
    for (let k = i + 2; k < n; k++) {
      let bj = -1, aj = 0;
      for (let j = i + 1; j < k; j++) { const a = tri(hull[i], hull[j], hull[k]); if (a > aj) { aj = a; bj = j; } }
      let bl = -1, al = 0;
      for (let l = k + 1; l < n + i; l++) { const a = tri(hull[i], hull[k], hull[l % n]); if (a > al) { al = a; bl = l % n; } }
      if (bj < 0 || bl < 0) continue;
      if (aj + al > best) { best = aj + al; res = [hull[i], hull[bj], hull[k], hull[bl]]; }
    }
  }
  return res;
}

function polyArea(q) {
  let a = 0;
  for (let i = 0; i < q.length; i++) { const p = q[i], r = q[(i + 1) % q.length]; a += p[0] * r[1] - r[0] * p[1]; }
  return Math.abs(a) / 2;
}
function anglesOk(q) {
  for (let i = 0; i < 4; i++) {
    const a = q[(i + 3) % 4], b = q[i], c = q[(i + 1) % 4];
    const v1x = a[0] - b[0], v1y = a[1] - b[1], v2x = c[0] - b[0], v2y = c[1] - b[1];
    const cos = (v1x * v2x + v1y * v2y) / ((Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y)) || 1);
    const deg = (Math.acos(clamp(cos, -1, 1)) * 180) / Math.PI;
    if (deg < 35 || deg > 145) return false;
  }
  return true;
}
/** how much of the line a→b lies on edge pixels (0…1) */
function support(map, w, h, a, b) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const n = Math.max(2, Math.round(len));
  let hit = 0, total = 0;
  for (let i = 0; i <= n; i++) {
    const t = i / n, x = Math.round(a[0] + (b[0] - a[0]) * t), y = Math.round(a[1] + (b[1] - a[1]) * t);
    if (x < 0 || y < 0 || x >= w || y >= h) continue;
    total++;
    if (map[y * w + x]) hit++;
  }
  return total ? hit / total : 0;
}
/** order corners top-left, top-right, bottom-right, bottom-left */
function sortQuad(q) {
  const cx = q.reduce((s, p) => s + p[0], 0) / 4, cy = q.reduce((s, p) => s + p[1], 0) / 4;
  const s = q.slice().sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  // atan2 order (y down): from left going clockwise on screen; start at the corner nearest the top-left
  let start = 0, bestV = Infinity;
  s.forEach((p, i) => { const v = p[0] + p[1]; if (v < bestV) { bestV = v; start = i; } });
  return [0, 1, 2, 3].map((i) => s[(start + i) % 4].slice());
}
const insetQuad = (w, h, f = 0.03) => [[w * f, h * f], [w * (1 - f), h * f], [w * (1 - f), h * (1 - f)], [w * f, h * (1 - f)]];
const fullQuad = (w, h) => [[0, 0], [w, 0], [w, h], [0, h]];
function isConvex(q) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
    const z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(z) < 1e-6) return false;
    if (!sign) sign = Math.sign(z);
    else if (Math.sign(z) !== sign) return false;
  }
  return true;
}

// ── straightening (homography + bilinear sampling) ──────────────────────────────────────────────────────────────────
/** the 3×3 matrix (h8 = 1) that maps the 4 points `from` onto the 4 points `to` */
function homography(from, to) {
  const A = [], B = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = from[i], [u, v] = to[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); B.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); B.push(v);
  }
  // Gaussian elimination with partial pivoting
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]]; [B[c], B[p]] = [B[p], B[c]];
    const d = A[c][c];
    if (Math.abs(d) < 1e-12) throw new Error("Those corners don't make a page");
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = A[r][c] / d;
      if (!f) continue;
      for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k];
      B[r] -= f * B[c];
    }
  }
  return B.map((b, i) => b / A[i][i]);
}

/** straighten srcCanvas's quad into warpCanvas; returns its ImageData */
function warp(quad) {
  // trim a sliver inside the corners: they sit right on the page edge, and without this a thin line of the desk / background
  // shows along the sides (very visible after Black & white)
  const cx = (quad[0][0] + quad[1][0] + quad[2][0] + quad[3][0]) / 4, cy = (quad[0][1] + quad[1][1] + quad[2][1] + quad[3][1]) / 4;
  const [tl, tr, br, bl] = quad.map(([x, y]) => [cx + (x - cx) * 0.985, cy + (y - cy) * 0.985]);
  quad = [tl, tr, br, bl];
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  let W = Math.max(d(tl, tr), d(bl, br)), H = Math.max(d(tl, bl), d(tr, br));
  const k = Math.min(1, MAX_OUT / Math.max(W, H));
  W = Math.max(8, Math.round(W * k)); H = Math.max(8, Math.round(H * k));
  const m = homography([[0, 0], [W, 0], [W, H], [0, H]], quad);
  const sw = srcCanvas.width, sh = srcCanvas.height;
  const src = ctx2d(srcCanvas, { willReadFrequently: true }).getImageData(0, 0, sw, sh).data;
  warpCanvas.width = W; warpCanvas.height = H;
  const wc = ctx2d(warpCanvas, { willReadFrequently: true });
  const out = wc.createImageData(W, H);
  const o = out.data;
  const [a, b, c, dd, e, f, g, hh] = m;
  const maxX = sw - 1, maxY = sh - 1;
  let j = 0;
  for (let y = 0; y < H; y++) {
    const yc = y + 0.5;
    for (let x = 0; x < W; x++, j += 4) {
      const xc = x + 0.5;
      const den = g * xc + hh * yc + 1;
      let sx = (a * xc + b * yc + c) / den - 0.5, sy = (dd * xc + e * yc + f) / den - 0.5;
      if (sx < 0) sx = 0; else if (sx > maxX) sx = maxX;
      if (sy < 0) sy = 0; else if (sy > maxY) sy = maxY;
      const x0 = sx | 0, y0 = sy | 0, x1 = x0 < maxX ? x0 + 1 : x0, y1 = y0 < maxY ? y0 + 1 : y0;
      const fx = sx - x0, fy = sy - y0;
      const i00 = (y0 * sw + x0) * 4, i10 = (y0 * sw + x1) * 4, i01 = (y1 * sw + x0) * 4, i11 = (y1 * sw + x1) * 4;
      const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
      o[j] = src[i00] * w00 + src[i10] * w10 + src[i01] * w01 + src[i11] * w11;
      o[j + 1] = src[i00 + 1] * w00 + src[i10 + 1] * w10 + src[i01 + 1] * w01 + src[i11 + 1] * w11;
      o[j + 2] = src[i00 + 2] * w00 + src[i10 + 2] * w10 + src[i01 + 2] * w01 + src[i11 + 2] * w11;
      o[j + 3] = 255;
    }
  }
  wc.putImageData(out, 0, 0);
  return out;
}

// ── filters ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const FILTERS = [
  { id: "original", label: "Original" },
  { id: "magic", label: "Magic color" },
  { id: "gray", label: "Grayscale" },
  { id: "bw", label: "Black & white" },
  { id: "lighten", label: "Lighten" },
];
const DEFAULT_FILTER = "magic";

/** the paper's brightness everywhere (so shadows and uneven light can be taken out): a function (x, y) → 0…255 */
function background(lum, w, h) {
  const b = Math.max(8, Math.round(Math.min(w, h) / 32));
  const bw = Math.ceil(w / b), bh = Math.ceil(h / b);
  let map = new Float32Array(bw * bh);
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      let m = 0;
      const x1 = Math.min(w, (bx + 1) * b), y1 = Math.min(h, (by + 1) * b);
      for (let y = by * b; y < y1; y += 2) for (let x = bx * b; x < x1; x += 2) { const v = lum[y * w + x]; if (v > m) m = v; }
      map[by * bw + bx] = m;
    }
  }
  // grow the bright paper over dark blocks (text, lines), then smooth
  const pass = (fn) => {
    const out = new Float32Array(bw * bh);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      let acc = fn === "max" ? 0 : 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= bw || yy >= bh) continue;
        const v = map[yy * bw + xx];
        if (fn === "max") { if (v > acc) acc = v; } else { acc += v; n++; }
      }
      out[y * bw + x] = fn === "max" ? acc : acc / n;
    }
    map = out;
  };
  pass("max"); pass("avg"); pass("avg");
  return (x, y) => {
    const fx = clamp(x / b - 0.5, 0, bw - 1), fy = clamp(y / b - 0.5, 0, bh - 1);
    const x0 = fx | 0, y0 = fy | 0, x1 = Math.min(x0 + 1, bw - 1), y1 = Math.min(y0 + 1, bh - 1);
    const tx = fx - x0, ty = fy - y0;
    return (map[y0 * bw + x0] * (1 - tx) + map[y0 * bw + x1] * tx) * (1 - ty) + (map[y1 * bw + x0] * (1 - tx) + map[y1 * bw + x1] * tx) * ty;
  };
}
function lumOf(d, n) {
  const lum = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) lum[i] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
  return lum;
}
function levels(lum, lowP = 0.01, highP = 0.99) {
  const hist = new Uint32Array(256);
  for (let i = 0; i < lum.length; i++) hist[lum[i] | 0]++;
  let acc = 0, lo = 0, hi = 255;
  const n = lum.length;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= n * lowP) { lo = v; break; } }
  acc = 0;
  for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= n * (1 - highP)) { hi = v; break; } }
  if (hi - lo < 30) { lo = Math.max(0, lo - 15); hi = Math.min(255, hi + 15); }
  return [lo, hi];
}

/** apply a filter to a copy of the image data */
function applyFilter(id, srcData) {
  const w = srcData.width, h = srcData.height, n = w * h;
  const out = new ImageData(new Uint8ClampedArray(srcData.data), w, h);
  const d = out.data;
  if (id === "original") return out;
  if (id === "lighten") {
    const lut = new Uint8ClampedArray(256);
    for (let v = 0; v < 256; v++) lut[v] = 255 * Math.pow(v / 255, 0.72) * 1.04;
    for (let j = 0; j < d.length; j += 4) { d[j] = lut[d[j]]; d[j + 1] = lut[d[j + 1]]; d[j + 2] = lut[d[j + 2]]; }
    return out;
  }
  const lum = lumOf(d, n);
  if (id === "gray") {
    const [lo, hi] = levels(lum);
    const k = 255 / (hi - lo);
    for (let i = 0, j = 0; i < n; i++, j += 4) { const v = (lum[i] - lo) * k; d[j] = d[j + 1] = d[j + 2] = v; }
    return out;
  }
  const bg = background(lum, w, h);
  if (id === "magic") {
    for (let y = 0, i = 0, j = 0; y < h; y++) {
      for (let x = 0; x < w; x++, i++, j += 4) {
        const k = 250 / Math.max(bg(x, y), 50);
        let r = d[j] * k, g = d[j + 1] * k, b = d[j + 2] * k;
        // deeper darks, a little more color
        r = (r - 28) * 1.13; g = (g - 28) * 1.13; b = (b - 28) * 1.13;
        const l = 0.299 * r + 0.587 * g + 0.114 * b;
        d[j] = l + (r - l) * 1.3; d[j + 1] = l + (g - l) * 1.3; d[j + 2] = l + (b - l) * 1.3;
      }
    }
    return out;
  }
  // bw: even out the light, then an adaptive (Bradley) threshold
  const norm = new Uint8ClampedArray(n);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) norm[i] = (lum[i] * 255) / Math.max(bg(x, y), 50);
  const integ = new Uint32Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) { row += norm[y * w + x]; integ[(y + 1) * (w + 1) + x + 1] = integ[y * (w + 1) + x + 1] + row; }
  }
  const s = Math.max(8, Math.round(Math.max(w, h) / 24)) >> 1;
  const t = 0.16;
  for (let y = 0, i = 0, j = 0; y < h; y++) {
    const y0 = Math.max(0, y - s), y1 = Math.min(h, y + s + 1);
    for (let x = 0; x < w; x++, i++, j += 4) {
      const x0 = Math.max(0, x - s), x1 = Math.min(w, x + s + 1);
      const count = (x1 - x0) * (y1 - y0);
      const sum = integ[y1 * (w + 1) + x1] - integ[y0 * (w + 1) + x1] - integ[y1 * (w + 1) + x0] + integ[y0 * (w + 1) + x0];
      const v = norm[i] * count < sum * (1 - t) && norm[i] < 215 ? 0 : 255;
      d[j] = d[j + 1] = d[j + 2] = v;
    }
  }
  return out;
}

// ── adding photos ───────────────────────────────────────────────────────────────────────────────────────────────────
function addPhotos(source) {
  if (saving) return;
  if (native) { post({ type: "pick", source }); return; }
  if (source === "camera") openCamera();
  else $("fileLibrary").click();
}
document.querySelectorAll("[data-add]").forEach((b) => b.addEventListener("click", () => addPhotos(b.dataset.add)));
for (const id of ["fileCamera", "fileLibrary"]) {
  $(id).addEventListener("change", (ev) => {
    const files = [...(ev.target.files || [])].filter((f) => !f.type || f.type.startsWith("image/"));
    ev.target.value = "";
    if (files.length) takeImages(files);
  });
}

/** photos in (Files / Blobs / data URLs): one → straight to the corners screen; several → all done automatically */
let queue = Promise.resolve();
function takeImages(list) {
  queue = queue.then(() => processImages(list)).catch((e) => fail("Couldn't add the photos", e));
}
let pending = []; // photos that came in while a page was being edited: added once it is done
async function processImages(list) {
  if (!list.length) return;
  if (editing) { pending.push(...list); return; }
  if (list.length === 1 && !editing) {
    busy("Finding the page…");
    try {
      await nextFrame();
      const img = await loadImage(list[0]);
      intoSrc(img, img.naturalWidth, img.naturalHeight);
      await startNewFromSrc();
    } finally { busy(null); }
    return;
  }
  let added = 0;
  try {
    for (let i = 0; i < list.length; i++) {
      busy(`Scanning page ${i + 1} of ${list.length}…`, i / list.length);
      await nextFrame();
      try {
        const img = await loadImage(list[i]);
        intoSrc(img, img.naturalWidth, img.naturalHeight);
        const quad = detectQuad(srcCanvas, srcCanvasW, srcCanvasH) || insetQuad(srcCanvasW, srcCanvasH);
        const src = await toBlob(srcCanvas, JPEG_SRC);
        const warped = warp(quad);
        const page = { id: nextId++, src, w: srcCanvasW, h: srcCanvasH, quad, filter: DEFAULT_FILTER, auto: null };
        await finishPage(page, applyFilter(DEFAULT_FILTER, warped));
        pages.push(page);
        added++;
      } catch (e) {
        fail(`Page ${i + 1} couldn't be scanned`, e);
      }
    }
  } finally { busy(null); }
  if (added) {
    if (pages.length === added && !titleEdited) $("title").value = defaultTitle();
    renderGrid(); changed();
    if (!editing) setView("pages");
    toast(`Added ${added} page${added === 1 ? "" : "s"} — tap a page to adjust it`);
  }
}

/** srcCanvas holds a new photo: find its edges and open the corners screen */
async function startNewFromSrc() {
  const src = await toBlob(srcCanvas, JPEG_SRC);
  const auto = detectQuad(srcCanvas, srcCanvasW, srcCanvasH);
  const page = { id: nextId++, src, w: srcCanvasW, h: srcCanvasH, quad: auto || insetQuad(srcCanvasW, srcCanvasH), filter: DEFAULT_FILTER };
  openCrop(page, true, auto);
  if (!auto) toast("Couldn't find the page edges — drag the corners");
}

/** keep the filtered result as the page's JPEG + a small thumbnail */
async function finishPage(page, data) {
  warpCanvas.width = data.width; warpCanvas.height = data.height;
  ctx2d(warpCanvas).putImageData(data, 0, 0);
  page.final = await toBlob(warpCanvas, JPEG_OUT);
  page.fw = data.width; page.fh = data.height;
  const k = Math.min(1, 360 / Math.max(data.width, data.height));
  thumbCanvas.width = Math.max(1, Math.round(data.width * k)); thumbCanvas.height = Math.max(1, Math.round(data.height * k));
  const tc = ctx2d(thumbCanvas);
  tc.imageSmoothingQuality = "high";
  tc.drawImage(warpCanvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
  const thumb = await toBlob(thumbCanvas, 0.8);
  if (page.thumb) URL.revokeObjectURL(page.thumb);
  page.thumb = URL.createObjectURL(thumb);
}

// ── the corners screen ──────────────────────────────────────────────────────────────────────────────────────────────
/** what is being edited: { page, isNew, auto (detected corners or null), quad, w, h, srcChanged } */
let editing = null;
const view = { k: 1, ox: 0, oy: 0, dpr: 1 }; // image → stage (CSS px)

function openCrop(page, isNew, auto) {
  editing = { page, isNew, auto: auto === undefined ? page.auto ?? null : auto, quad: page.quad.map((p) => p.slice()), w: page.w, h: page.h, srcChanged: false };
  closeMenu();
  setView("crop");
  $("cropCancelLbl").textContent = isNew ? "Cancel" : "Back";
  const found = isNew && !!editing.auto;
  $("cropHintText").textContent = found ? "Page found — drag the circles to fine-tune" : isNew ? "Drag the circles to the page corners" : "Drag the circles or edges to adjust";
  $("cropHint").classList.toggle("ok", found);
  $("cropHint").classList.remove("hidden");
  layoutCrop();
}
async function reEdit(page) {
  if (saving) return;
  busy("Opening…");
  try {
    await nextFrame();
    const img = await loadImage(page.src);
    srcCanvas.width = page.w; srcCanvas.height = page.h;
    ctx2d(srcCanvas).drawImage(img, 0, 0, page.w, page.h);
    srcCanvasW = page.w; srcCanvasH = page.h;
    openCrop(page, false);
  } catch (e) { fail("Couldn't open that page", e); } finally { busy(null); }
}

function layoutCrop() {
  if (!editing || document.body.dataset.view !== "crop") return;
  const st = $("cropStage");
  const sw = st.clientWidth, sh = st.clientHeight;
  if (!sw || !sh) return;
  const padding = 26;
  const k = Math.min((sw - padding * 2) / editing.w, (sh - padding * 2) / editing.h);
  view.k = k; view.ox = (sw - editing.w * k) / 2; view.oy = (sh - editing.h * k) / 2;
  view.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  for (const c of [$("cropBase"), $("cropOverlay")]) {
    c.width = Math.round(sw * view.dpr); c.height = Math.round(sh * view.dpr);
    c.style.width = sw + "px"; c.style.height = sh + "px";
  }
  const bc = ctx2d($("cropBase"));
  bc.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  bc.clearRect(0, 0, sw, sh);
  bc.imageSmoothingQuality = "high";
  bc.drawImage(srcCanvas, view.ox, view.oy, editing.w * k, editing.h * k);
  paintCrop();
}
const toStage = ([x, y]) => [view.ox + x * view.k, view.oy + y * view.k];
const toImage = (sx, sy) => [(sx - view.ox) / view.k, (sy - view.oy) / view.k];

/** the handle under a stage point: 0…3 corners, 4…7 edge middles (edge i → i+1), or -1 */
function edgeMids(q) {
  return q.map((p, i) => { const r = q[(i + 1) % 4]; return [(p[0] + r[0]) / 2, (p[1] + r[1]) / 2, Math.hypot(r[0] - p[0], r[1] - p[1]), Math.atan2(r[1] - p[1], r[0] - p[0])]; });
}
function handleAt(x, y, mouse) {
  const q = editing.quad.map(toStage);
  let best = -1, bd = mouse ? 24 : 44;
  q.forEach(([qx, qy], i) => { const d = Math.hypot(qx - x, qy - y); if (d < bd) { bd = d; best = i; } });
  if (best >= 0) return best;
  bd = mouse ? 20 : 34;
  edgeMids(q).forEach(([mx, my, len], i) => { if (len < 90) return; const d = Math.hypot(mx - x, my - y); if (d < bd) { bd = d; best = 4 + i; } });
  return best;
}

function paintCrop(active = -1) {
  const c = $("cropOverlay");
  const g = ctx2d(c);
  const sw = c.width / view.dpr, sh = c.height / view.dpr;
  g.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  g.clearRect(0, 0, sw, sh);
  const q = editing.quad.map(toStage);
  const ok = isConvex(editing.quad);
  const col = ok ? "#2f7fe0" : "#e11d48";
  // dim everything outside the page
  g.beginPath();
  g.rect(0, 0, sw, sh);
  g.moveTo(q[0][0], q[0][1]); for (let i = 3; i >= 1; i--) g.lineTo(q[i][0], q[i][1]); g.closePath();
  g.fillStyle = "rgba(6,10,18,0.6)";
  g.fill("evenodd");
  // a light tint inside + the outline
  g.beginPath();
  q.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.closePath();
  g.fillStyle = ok ? "rgba(47,127,224,0.08)" : "rgba(225,29,72,0.10)"; g.fill();
  g.save();
  g.shadowColor = "rgba(0,0,0,0.45)"; g.shadowBlur = 6;
  g.lineWidth = 2.5; g.strokeStyle = col; g.lineJoin = "round"; g.stroke();
  g.restore();
  // edge middles: small white pills along each edge
  edgeMids(q).forEach(([mx, my, len, ang], i) => {
    if (len < 90) return;
    const on = active === 4 + i;
    g.save();
    g.translate(mx, my); g.rotate(ang);
    g.lineCap = "round";
    g.shadowColor = "rgba(0,0,0,0.4)"; g.shadowBlur = 5;
    g.beginPath(); g.moveTo(-12, 0); g.lineTo(12, 0);
    g.lineWidth = on ? 13 : 11; g.strokeStyle = col; g.stroke();
    g.shadowBlur = 0;
    g.lineWidth = on ? 8 : 6.5; g.strokeStyle = "#fff"; g.stroke();
    g.restore();
  });
  // corners: big circles with a white ring
  q.forEach(([x, y], i) => {
    const on = i === active;
    const r = on ? 18 : 14;
    g.save();
    g.shadowColor = "rgba(0,0,0,0.45)"; g.shadowBlur = 8;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2);
    g.fillStyle = on ? "rgba(47,127,224,0.35)" : "rgba(255,255,255,0.18)"; g.fill();
    g.lineWidth = 3.5; g.strokeStyle = "#fff"; g.stroke();
    g.restore();
    g.beginPath(); g.arc(x, y, r + 2.2, 0, Math.PI * 2);
    g.lineWidth = 1.5; g.strokeStyle = col; g.stroke();
    g.beginPath(); g.arc(x, y, on ? 5 : 4.5, 0, Math.PI * 2); g.fillStyle = col; g.fill();
  });
}

function paintLoupe(pt, fingerX, fingerY) {
  const L = $("loupe");
  const size = 124, ratio = Math.min(window.devicePixelRatio || 1, 2.5);
  if (L.width !== size * ratio) { L.width = size * ratio; L.height = size * ratio; }
  const st = $("cropStage");
  // out of the finger's way: top-left, or top-right when the finger is up there
  const left = fingerX < st.clientWidth / 2 && fingerY < 170 ? st.clientWidth - size - 12 : 12;
  L.style.left = left + "px"; L.style.top = "12px";
  L.classList.remove("hidden");
  const g = ctx2d(L);
  const Z = 3; // magnification relative to the screen
  const [px, py] = pt;
  const scale = (view.k * Z * ratio); // image px → loupe px
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.fillStyle = "#000"; g.fillRect(0, 0, L.width, L.height);
  g.save();
  g.beginPath(); g.arc(L.width / 2, L.height / 2, L.width / 2, 0, Math.PI * 2); g.clip();
  g.setTransform(scale, 0, 0, scale, L.width / 2 - px * scale, L.height / 2 - py * scale);
  g.imageSmoothingQuality = "high";
  g.drawImage(srcCanvas, 0, 0);
  g.beginPath();
  editing.quad.forEach(([x, y], j) => (j ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.closePath();
  g.lineWidth = 2 / scale * ratio; g.strokeStyle = "#2f7fe0"; g.stroke();
  g.restore();
  g.setTransform(1, 0, 0, 1, 0, 0);
  const c = L.width / 2;
  g.strokeStyle = "#fff"; g.lineWidth = 1.5 * ratio;
  g.beginPath(); g.moveTo(c - 12 * ratio, c); g.lineTo(c + 12 * ratio, c); g.moveTo(c, c - 12 * ratio); g.lineTo(c, c + 12 * ratio); g.stroke();
}

{
  const o = $("cropOverlay");
  let drag = null; // { h, dx, dy, sx, sy, start, id }  h: 0…3 corner, 4…7 edge middle
  const at = (ev) => { const r = o.getBoundingClientRect(); return [ev.clientX - r.left, ev.clientY - r.top]; };
  const loupePoint = (h) => {
    if (h < 4) return editing.quad[h];
    const a = editing.quad[h - 4], b = editing.quad[(h - 3) % 4];
    return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  };
  o.addEventListener("pointerdown", (ev) => {
    if (!editing || drag) return;
    const [x, y] = at(ev);
    const h = handleAt(x, y, ev.pointerType === "mouse");
    if (h < 0) return;
    ev.preventDefault();
    o.setPointerCapture(ev.pointerId);
    const q = editing.quad.map(toStage);
    drag = h < 4
      ? { h, dx: q[h][0] - x, dy: q[h][1] - y, id: ev.pointerId }
      : { h, sx: x, sy: y, start: editing.quad.map((p) => p.slice()), id: ev.pointerId };
    $("cropHint").classList.add("hidden");
    paintCrop(h); paintLoupe(loupePoint(h), x, y);
  });
  o.addEventListener("pointermove", (ev) => {
    if (!editing) return;
    if (!drag) {
      if (ev.pointerType === "mouse") { const [x, y] = at(ev); o.style.cursor = handleAt(x, y, true) >= 0 ? "grab" : "default"; }
      return;
    }
    if (ev.pointerId !== drag.id) return;
    ev.preventDefault();
    const [x, y] = at(ev);
    if (drag.h < 4) {
      const [ix, iy] = toImage(x + drag.dx, y + drag.dy);
      editing.quad[drag.h] = [clamp(ix, 0, editing.w), clamp(iy, 0, editing.h)];
    } else {
      // an edge moves both its corners
      const e = drag.h - 4, ddx = (x - drag.sx) / view.k, ddy = (y - drag.sy) / view.k;
      for (const i of [e, (e + 1) % 4]) editing.quad[i] = [clamp(drag.start[i][0] + ddx, 0, editing.w), clamp(drag.start[i][1] + ddy, 0, editing.h)];
    }
    paintCrop(drag.h); paintLoupe(loupePoint(drag.h), x, y);
  });
  const end = (ev) => {
    if (!drag || ev.pointerId !== drag.id) return;
    drag = null;
    $("loupe").classList.add("hidden");
    paintCrop();
  };
  o.addEventListener("pointerup", end);
  o.addEventListener("pointercancel", end);
}

$("cropFull").addEventListener("click", () => { if (!editing) return; editing.quad = fullQuad(editing.w, editing.h); paintCrop(); });
$("cropAuto").addEventListener("click", () => {
  if (!editing) return;
  if (editing.auto === undefined || editing.auto === null) editing.auto = detectQuad(srcCanvas, editing.w, editing.h);
  if (editing.auto) { editing.quad = editing.auto.map((p) => p.slice()); paintCrop(); }
  else { editing.quad = insetQuad(editing.w, editing.h); paintCrop(); toast("Couldn't find the page edges — drag the corners"); }
});
$("cropRotate").addEventListener("click", () => {
  if (!editing) return;
  // turn the photo a quarter clockwise: (x, y) → (h − y, x)
  const w = editing.w, h = editing.h;
  tmpCanvas.width = h; tmpCanvas.height = w;
  const t = ctx2d(tmpCanvas);
  t.setTransform(0, 1, -1, 0, h, 0);
  t.drawImage(srcCanvas, 0, 0);
  t.setTransform(1, 0, 0, 1, 0, 0);
  srcCanvas.width = h; srcCanvas.height = w;
  ctx2d(srcCanvas).drawImage(tmpCanvas, 0, 0);
  tmpCanvas.width = tmpCanvas.height = 1; // free it
  srcCanvasW = h; srcCanvasH = w;
  const turn = (q) => sortQuad(q.map(([x, y]) => [h - y, x]));
  editing.quad = turn(editing.quad);
  if (editing.auto) editing.auto = turn(editing.auto);
  editing.w = h; editing.h = w; editing.srcChanged = true;
  layoutCrop();
});
$("cropCancel").addEventListener("click", () => { editing = null; warpData = null; homeView(); });
$("cropNext").addEventListener("click", async () => {
  if (!editing) return;
  if (!isConvex(editing.quad)) { toast("The corners cross — make them a box"); return; }
  busy("Straightening…");
  try {
    await nextFrame();
    warpData = warp(editing.quad);
    filterId = editing.page.filter || DEFAULT_FILTER;
    setView("filter");
    buildFilterThumbs();
    await showFilter(filterId);
  } catch (e) { fail("Couldn't straighten the page", e); } finally { busy(null); }
});

// ── the filter screen ───────────────────────────────────────────────────────────────────────────────────────────────
let warpData = null; // the straightened page (unfiltered) while the filter screen is open
let filterId = DEFAULT_FILTER;
let filtered = null; // its filtered version
let filterRun = 0;

function buildFilterThumbs() {
  const box = $("filters");
  box.replaceChildren();
  // a small copy of the page for the previews
  const k = Math.min(1, 168 / Math.max(warpData.width, warpData.height));
  const tw = Math.max(1, Math.round(warpData.width * k)), th = Math.max(1, Math.round(warpData.height * k));
  thumbCanvas.width = tw; thumbCanvas.height = th;
  const tc = ctx2d(thumbCanvas, { willReadFrequently: true });
  tc.imageSmoothingQuality = "high";
  tc.drawImage(warpCanvas, 0, 0, tw, th);
  const small = tc.getImageData(0, 0, tw, th);
  // "Apply to all pages" when there are other pages
  const others = pages.filter((p) => p !== editing?.page).length;
  $("applyAllRow").classList.toggle("hidden", others < 1);
  $("applyAllSub").textContent = others ? `(${others + 1} pages)` : "";
  for (const f of FILTERS) {
    const b = document.createElement("button");
    b.className = "fbtn" + (f.id === filterId ? " on" : "");
    b.dataset.filter = f.id;
    b.setAttribute("aria-label", f.label);
    const box2 = document.createElement("span");
    box2.className = "fthumb";
    const c = document.createElement("canvas");
    c.width = tw; c.height = th;
    ctx2d(c).putImageData(applyFilter(f.id, small), 0, 0);
    const chk = document.createElement("span");
    chk.className = "fcheck";
    chk.innerHTML = ICON.check;
    box2.append(c, chk);
    const lbl = document.createElement("span");
    lbl.textContent = f.label;
    b.append(box2, lbl);
    b.addEventListener("click", () => showFilter(f.id));
    box.append(b);
  }
}
async function showFilter(id) {
  filterId = id;
  document.querySelectorAll(".fbtn").forEach((b) => { b.classList.toggle("on", b.dataset.filter === id); b.setAttribute("aria-pressed", String(b.dataset.filter === id)); });
  { // keep the chosen chip in view (scrollIntoView would also scroll the host page around the iframe)
    const on = document.querySelector(".fbtn.on"), row = $("filters");
    if (on) { const l = on.offsetLeft - row.offsetLeft, r = l + on.offsetWidth; if (l < row.scrollLeft) row.scrollLeft = l - 12; else if (r > row.scrollLeft + row.clientWidth) row.scrollLeft = r - row.clientWidth + 12; }
  }
  const run = ++filterRun;
  const out = $("filterOut");
  await nextFrame();
  if (run !== filterRun || !warpData) return;
  try {
    filtered = applyFilter(id, warpData);
    out.width = filtered.width; out.height = filtered.height;
    ctx2d(out).putImageData(filtered, 0, 0);
  } catch (e) { fail("Couldn't apply that filter", e); }
}
$("filterBack").addEventListener("click", () => { warpData = null; filtered = null; setView("crop"); layoutCrop(); });
$("filterDone").addEventListener("click", async () => {
  if (!editing || !filtered) return;
  busy("Saving the page…");
  try {
    await nextFrame();
    const page = editing.page;
    page.quad = editing.quad.map((p) => p.slice());
    page.auto = editing.auto;
    page.filter = filterId;
    if (editing.srcChanged) { page.src = await toBlob(srcCanvas, JPEG_SRC); page.w = editing.w; page.h = editing.h; }
    await finishPage(page, filtered);
    if (editing.isNew) {
      pages.push(page);
      if (pages.length === 1 && !titleEdited) $("title").value = defaultTitle();
    }
    const toAll = !$("applyAllRow").classList.contains("hidden") && $("applyAll").checked;
    editing = null; warpData = null; filtered = null;
    $("filterOut").width = $("filterOut").height = 1;
    if (toAll) await filterOthers(page, page.filter);
    renderGrid(); changed();
    setView("pages");
  } catch (e) { fail("Couldn't keep the page", e); } finally { busy(null); }
});

/** give every other page the same filter (straightened again from its photo) */
async function filterOthers(except, id) {
  const list = pages.filter((p) => p !== except && p.filter !== id);
  const label = FILTERS.find((f) => f.id === id)?.label || "filter";
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    busy(`Applying ${label} to all pages…`, i / list.length);
    await nextFrame();
    try {
      const img = await loadImage(p.src);
      srcCanvas.width = p.w; srcCanvas.height = p.h;
      ctx2d(srcCanvas).drawImage(img, 0, 0, p.w, p.h);
      srcCanvasW = p.w; srcCanvasH = p.h;
      await finishPage(p, applyFilter(id, warp(p.quad)));
      p.filter = id;
    } catch (e) { fail(`Page ${pages.indexOf(p) + 1} couldn't be changed`, e); }
  }
  if (list.length) toast(`${label} applied to all ${pages.length} pages`);
}

// ── the pages grid ──────────────────────────────────────────────────────────────────────────────────────────────────
const SVG = (d, w = 2) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const ICON = {
  grip: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>',
  more: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>',
  plus: SVG('<path d="M12 5v14M5 12h14"/>', 2.2),
  check: SVG('<path d="M20 6 9 17l-5-5"/>', 3.2),
  camera: SVG('<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z"/><circle cx="12" cy="13" r="3.5"/>'),
  photos: SVG('<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/>'),
  chev: SVG('<path d="m9 18 6-6-6-6"/>', 2.2),
};
function renderGrid() {
  const grid = $("grid");
  grid.replaceChildren();
  pages.forEach((p, i) => {
    const card = document.createElement("div");
    card.className = "card";
    card.dataset.id = String(p.id);
    const fl = FILTERS.find((f) => f.id === p.filter)?.label || "";
    card.innerHTML = `<div class="thumb" role="button" tabindex="0" title="Tap to adjust"><img alt="Page ${i + 1}" draggable="false"><span class="num">${i + 1}</span></div>
      <div class="cap"><button class="iconbtn grip" title="Drag to move" aria-label="Drag to move">${ICON.grip}</button><span></span><button class="iconbtn more" title="More" aria-label="Page ${i + 1} options" aria-haspopup="menu">${ICON.more}</button></div>`;
    card.querySelector("img").src = p.thumb;
    card.querySelector(".cap span").textContent = fl;
    const thumb = card.querySelector(".thumb"), more = card.querySelector(".more");
    // tap → adjust again; long-press / right-click → the menu
    let lp = null, lpXY = null, suppress = false;
    thumb.addEventListener("pointerdown", (ev) => {
      if (ev.pointerType === "mouse" || saving) return;
      lpXY = [ev.clientX, ev.clientY];
      clearTimeout(lp);
      lp = setTimeout(() => { suppress = true; navigator.vibrate?.(12); openMenu(p, more); }, 480);
    });
    thumb.addEventListener("pointermove", (ev) => { if (lpXY && Math.hypot(ev.clientX - lpXY[0], ev.clientY - lpXY[1]) > 10) { clearTimeout(lp); lpXY = null; } });
    for (const t of ["pointerup", "pointercancel", "pointerleave"]) thumb.addEventListener(t, () => { clearTimeout(lp); lpXY = null; });
    thumb.addEventListener("contextmenu", (ev) => { ev.preventDefault(); if (!suppress) openMenu(p, more); });
    thumb.addEventListener("click", () => { if (suppress) { suppress = false; return; } reEdit(p); });
    thumb.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); reEdit(p); } });
    more.addEventListener("click", () => { if (menuPage === p) closeMenu(); else openMenu(p, more); });
    hookGrip(card.querySelector(".grip"), card);
    grid.append(card);
  });
  const add = document.createElement("div");
  add.className = "addcard";
  add.innerHTML = `<span class="addic">${ICON.plus}</span><b>Add page</b><div class="addbtns"><button data-src="camera">${ICON.camera}Take a photo</button><button data-src="library">${ICON.photos}Upload photos</button></div>`;
  add.querySelectorAll("[data-src]").forEach((b) => b.addEventListener("click", () => addPhotos(b.dataset.src)));
  grid.append(add);
  $("count").textContent = pages.length ? `${pages.length} page${pages.length === 1 ? "" : "s"}` : "";
}

// the "⋯" menu
let menuPage = null;
function openMenu(p, anchor) {
  if (saving) return;
  const i = pages.indexOf(p);
  if (i < 0) return;
  menuPage = p;
  const m = $("menu");
  m.querySelector('[data-act="left"]').disabled = i <= 0;
  m.querySelector('[data-act="right"]').disabled = i >= pages.length - 1;
  m.classList.remove("hidden");
  const r = anchor.getBoundingClientRect();
  const mw = m.offsetWidth, mh = m.offsetHeight;
  const left = clamp(r.right - mw, 8, window.innerWidth - mw - 8);
  let top = r.bottom + 6;
  if (top + mh > window.innerHeight - 8) top = Math.max(8, r.top - mh - 6);
  m.style.left = `${left}px`; m.style.top = `${top}px`;
}
function closeMenu() {
  if (!menuPage) return;
  menuPage = null;
  $("menu").classList.add("hidden");
}
$("menu").addEventListener("click", (ev) => {
  const b = ev.target.closest("[data-act]");
  if (!b || b.disabled) return;
  const p = menuPage;
  closeMenu();
  if (!p) return;
  if (b.dataset.act === "edit") reEdit(p);
  else pageAction(p, b.dataset.act);
});
document.addEventListener("pointerdown", (ev) => { if (menuPage && !ev.target.closest?.("#menu") && !ev.target.closest?.(".more")) closeMenu(); }, true);
document.addEventListener("keydown", (ev) => { if (ev.key === "Escape") closeMenu(); });
$("grid").addEventListener("scroll", closeMenu, { passive: true });
window.addEventListener("resize", closeMenu);

function pageAction(p, act) {
  const i = pages.indexOf(p);
  if (i < 0 || saving) return;
  if (act === "left" && i > 0) { pages.splice(i, 1); pages.splice(i - 1, 0, p); }
  else if (act === "right" && i < pages.length - 1) { pages.splice(i, 1); pages.splice(i + 1, 0, p); }
  else if (act === "del") {
    pages.splice(i, 1);
    toast(`Page ${i + 1} deleted`, "Undo", () => { pages.splice(Math.min(i, pages.length), 0, p); renderGrid(); changed(); setView("pages"); });
    // its thumbnail stays until the Undo chance is gone
    setTimeout(() => { if (!pages.includes(p) && p.thumb) { URL.revokeObjectURL(p.thumb); p.thumb = ""; } }, 6000);
  }
  renderGrid(); changed();
  if (!pages.length) setView("start");
}
/** "Start over": clear every page and go back to the start screen (Undo brings them back for a few seconds) */
$("startOver").addEventListener("click", () => {
  if (saving || !pages.length) return;
  const gone = pages.splice(0);
  renderGrid(); changed(); setView("start");
  toast(gone.length > 1 ? `${gone.length} pages cleared` : "Page cleared", "Undo", () => {
    pages.splice(0, pages.length, ...gone, ...pages); renderGrid(); changed(); setView("pages");
  });
  setTimeout(() => gone.forEach((p) => { if (!pages.includes(p) && p.thumb) { URL.revokeObjectURL(p.thumb); p.thumb = ""; } }), 6000);
});
/** drag the grip to move a page */
function hookGrip(grip, card) {
  let id = null, scrollTimer = null, lastY = 0;
  const grid = $("grid");
  grip.addEventListener("pointerdown", (ev) => {
    if (saving) return;
    ev.preventDefault(); ev.stopPropagation();
    id = ev.pointerId;
    grip.setPointerCapture(id);
    card.classList.add("dragging");
    lastY = ev.clientY;
    scrollTimer = setInterval(() => {
      const r = grid.getBoundingClientRect();
      if (lastY < r.top + 50) grid.scrollTop -= 12;
      else if (lastY > r.bottom - 50) grid.scrollTop += 12;
    }, 30);
  });
  grip.addEventListener("pointermove", (ev) => {
    if (ev.pointerId !== id) return;
    ev.preventDefault();
    lastY = ev.clientY;
    const el = document.elementFromPoint(ev.clientX, ev.clientY);
    const over = el?.closest?.(".card");
    if (!over || over === card) return;
    const r = over.getBoundingClientRect();
    const after = ev.clientX > r.left + r.width / 2;
    grid.insertBefore(card, after ? over.nextSibling : over);
  });
  const end = (ev) => {
    if (ev.pointerId !== id) return;
    id = null;
    clearInterval(scrollTimer);
    card.classList.remove("dragging");
    const order = [...grid.querySelectorAll(".card")].map((c) => Number(c.dataset.id));
    const before = pages.map((p) => p.id).join();
    pages = order.map((pid) => pages.find((p) => p.id === pid)).filter(Boolean);
    renderGrid();
    if (pages.map((p) => p.id).join() !== before) changed();
  };
  grip.addEventListener("pointerup", end);
  grip.addEventListener("pointercancel", end);
}
$("title").addEventListener("input", () => { titleEdited = true; });
// page size: a segmented control kept in step with the (hidden) select
function setSize(v, remember) {
  if (![...$("size").options].some((o) => o.value === v)) v = "auto";
  $("size").value = v;
  document.querySelectorAll("#sizeSeg [data-size]").forEach((b) => { const on = b.dataset.size === v; b.classList.toggle("on", on); b.setAttribute("aria-checked", String(on)); });
  if (remember) { try { localStorage.setItem("scan.size", v); } catch {} }
}
document.querySelectorAll("#sizeSeg [data-size]").forEach((b) => b.addEventListener("click", () => setSize(b.dataset.size, true)));
$("title").addEventListener("keydown", (ev) => { if (ev.key === "Enter") ev.target.blur(); });
{ let v = "auto"; try { v = localStorage.getItem("scan.size") || "auto"; } catch {} setSize(v); }

// ── save as PDF ─────────────────────────────────────────────────────────────────────────────────────────────────────
const SIZES = { a4: [595.28, 841.89], letter: [612, 792] };
let saveTimer = null;
let lastSave = null;
$("save").addEventListener("click", async () => {
  if (saving || !pages.length) return;
  saving = true;
  closeMenu();
  saveBtn("Saving…", true);
  try {
    const title = ($("title").value || "").trim() || defaultTitle();
    const doc = await PDFDocument.create();
    doc.setTitle(title);
    doc.setCreator("Scanner");
    doc.setProducer("Scanner");
    const mode = $("size").value;
    for (let i = 0; i < pages.length; i++) {
      busy(`Adding page ${i + 1} of ${pages.length}…`, i / pages.length);
      await nextFrame();
      const p = pages[i];
      const img = await doc.embedJpg(new Uint8Array(await p.final.arrayBuffer()));
      const iw = img.width, ih = img.height;
      if (mode === "a4" || mode === "letter") {
        let [pw, ph] = SIZES[mode];
        if (iw > ih) [pw, ph] = [ph, pw];
        const margin = 14;
        const k = Math.min((pw - margin * 2) / iw, (ph - margin * 2) / ih);
        const page = doc.addPage([pw, ph]);
        page.drawImage(img, { x: (pw - iw * k) / 2, y: (ph - ih * k) / 2, width: iw * k, height: ih * k });
      } else {
        // the page is the picture: long side as long as A4's
        const k = 841.89 / Math.max(iw, ih);
        const page = doc.addPage([iw * k, ih * k]);
        page.drawImage(img, { x: 0, y: 0, width: iw * k, height: ih * k });
      }
    }
    busy("Building your PDF…", 1);
    const out = await doc.save();
    let bin = "";
    for (let i = 0; i < out.length; i += 0x8000) bin += String.fromCharCode.apply(null, out.subarray(i, i + 0x8000));
    busy("Saving your PDF…");
    lastSave = { title, pages: pages.length };
    post({ type: "scanned", b64: btoa(bin), pages: pages.length, title });
    bin = "";
    // the app answers with "saveResult"; don't stay stuck if it never does
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { if (saving) window.officeSaveResult({ ok: false, message: "No answer — try again" }); }, 120000);
  } catch (e) {
    saving = false;
    busy(null);
    saveBtn("Save PDF", false);
    fail("Couldn't make the PDF", e);
  }
});
window.officeSaveResult = (r) => {
  if (!saving) return;
  clearTimeout(saveTimer);
  saving = false;
  busy(null);
  if (r?.ok) {
    savedState = true;
    post({ type: "dirty", dirty: false });
    saveBtn("Saved", true);
    const n = lastSave?.pages || pages.length;
    showDone("PDF saved", `${n} page${n === 1 ? "" : "s"}${lastSave?.title ? ` · ${lastSave.title}` : ""}`);
    // then a fresh start: coming back to the Scanner (Back from the new PDF) shows the start screen with the new scan
    // in "Recent", not the pages that were just saved
    setTimeout(() => {
      if (saving || !savedState) return; // something new was added meanwhile
      pages.splice(0).forEach((p) => { if (p.thumb) { URL.revokeObjectURL(p.thumb); p.thumb = ""; } });
      titleEdited = false;
      $("title").value = defaultTitle();
      renderGrid(); changed(); saveBtn("Save PDF", true);
      setView("start");
    }, 1600);
  } else {
    saveBtn("Save PDF", pages.length === 0);
    toast(r?.message || "Not saved — try again");
  }
};

// ── web camera (getUserMedia) ───────────────────────────────────────────────────────────────────────────────────────
let stream = null;
let facing = "environment";
let liveTimer = null;
async function openCamera() {
  if (!navigator.mediaDevices?.getUserMedia) { $("fileCamera").click(); return; }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1440 } } });
  } catch (e) {
    console.warn("camera unavailable", e);
    stream = null;
    $("fileCamera").click(); // the browser's own camera / file picker
    return;
  }
  const v = $("video");
  v.srcObject = stream;
  setView("camera");
  try { await v.play(); } catch {}
  clearInterval(liveTimer);
  liveTimer = setInterval(liveDetect, 450);
}
function stopCamera() {
  clearInterval(liveTimer); liveTimer = null;
  if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
  const v = $("video");
  if (v.srcObject) v.srcObject = null;
  const o = $("camOverlay");
  ctx2d(o).clearRect(0, 0, o.width, o.height);
}
/** where the video picture sits on screen (object-fit: contain) */
function videoRect() {
  const v = $("video");
  const W = v.clientWidth, H = v.clientHeight, vw = v.videoWidth, vh = v.videoHeight;
  const k = Math.min(W / vw, H / vh);
  return { k, x: (W - vw * k) / 2, y: (H - vh * k) / 2, W, H };
}
function liveDetect() {
  const v = $("video");
  if (!stream || !v.videoWidth || document.hidden) return;
  const q = detectQuad(v, v.videoWidth, v.videoHeight);
  const o = $("camOverlay");
  const r = videoRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (o.width !== Math.round(r.W * dpr) || o.height !== Math.round(r.H * dpr)) { o.width = Math.round(r.W * dpr); o.height = Math.round(r.H * dpr); }
  const g = ctx2d(o);
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, r.W, r.H);
  if (!q) return;
  g.beginPath();
  q.forEach(([x, y], i) => { const X = r.x + x * r.k, Y = r.y + y * r.k; if (i) g.lineTo(X, Y); else g.moveTo(X, Y); });
  g.closePath();
  g.fillStyle = "rgba(47,127,224,0.18)"; g.fill();
  g.lineWidth = 3; g.strokeStyle = "#2f7fe0"; g.stroke();
}
$("camClose").addEventListener("click", () => homeView());
$("camPhotos").addEventListener("click", () => { homeView(); $("fileLibrary").click(); });
$("camFlip").addEventListener("click", async () => {
  facing = facing === "environment" ? "user" : "environment";
  stopCamera();
  await openCamera();
});
$("shutter").addEventListener("click", () => {
  const v = $("video");
  if (!stream || !v.videoWidth) return;
  intoSrc(v, v.videoWidth, v.videoHeight);
  stopCamera();
  queue = queue.then(async () => {
    busy("Finding the page…");
    try { await nextFrame(); await startNewFromSrc(); } finally { busy(null); }
  }).catch((e) => { fail("Couldn't use that photo", e); homeView(); });
});

// ── start screen: sign, recent scans, drag & drop ──────────────────────────────────────────────────────────────────
$("signBtn").addEventListener("click", () => post({ type: "sign", supportsImages: true }));

function relTime(ts) {
  let t = Number(ts);
  if (!Number.isFinite(t) || t <= 0) return "";
  if (t < 1e12) t *= 1000; // seconds
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return "Just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 172800) return "Yesterday";
  if (s < 604800) return `${Math.floor(s / 86400)}d ago`;
  const d = new Date(t);
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short", ...(d.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) });
}
let recentGot = false;
const recentTimer = setTimeout(() => { if (!recentGot) $("recentWrap").classList.add("hidden"); }, 4000);
function showRecent(items) {
  recentGot = true;
  clearTimeout(recentTimer);
  const list = (Array.isArray(items) ? items : []).filter((it) => it && it.id != null && it.id !== "").slice(0, 8);
  const box = $("recent");
  box.removeAttribute("aria-busy");
  box.replaceChildren();
  $("recentWrap").classList.toggle("hidden", !list.length);
  for (const it of list) {
    const b = document.createElement("button");
    b.className = "ritem";
    b.innerHTML = `<span class="pdfic">PDF</span><span class="tl"><b></b><small></small></span>${ICON.chev.replace("<svg", '<svg class="chev"')}`;
    b.querySelector("b").textContent = String(it.title || "Untitled scan");
    b.querySelector("small").textContent = relTime(it.updatedAt);
    b.addEventListener("click", () => post({ type: "open", id: String(it.id) }));
    box.append(b);
  }
}

// drop pictures onto the page (web only)
{
  let depth = 0;
  const hasFiles = (ev) => [...(ev.dataTransfer?.types || [])].includes("Files");
  const dropOk = () => !native && !saving && (document.body.dataset.view === "start" || document.body.dataset.view === "pages");
  const hide = () => { depth = 0; $("drop").classList.add("hidden"); };
  window.addEventListener("dragenter", (ev) => {
    if (!hasFiles(ev)) return;
    ev.preventDefault();
    if (!dropOk()) return;
    depth++;
    closeMenu();
    $("drop").classList.remove("hidden");
  });
  window.addEventListener("dragover", (ev) => {
    if (!hasFiles(ev)) return;
    ev.preventDefault();
    ev.dataTransfer.dropEffect = dropOk() ? "copy" : "none";
  });
  window.addEventListener("dragleave", (ev) => {
    if (!hasFiles(ev)) return;
    depth = Math.max(0, depth - 1);
    if (!depth) hide();
  });
  window.addEventListener("drop", (ev) => {
    if (!hasFiles(ev)) return;
    ev.preventDefault(); // never let the browser open the file instead
    hide();
    if (!dropOk()) return;
    const files = [...(ev.dataTransfer.files || [])].filter((f) => f.type ? f.type.startsWith("image/") : /\.(jpe?g|png|webp|gif|bmp|heic|heif)$/i.test(f.name));
    if (!files.length) { toast("Only pictures can be scanned — try a JPG or PNG"); return; }
    takeImages(files);
  });
  window.addEventListener("blur", hide);
}

// Signing needs the whole document, including margins. Keep this separate from any pending crop.
async function prepareSignatureDocument(image, title) {
  try {
    const photo = await loadImage(image);
    const scale = Math.min(1, MAX_SRC / Math.max(photo.naturalWidth, photo.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(photo.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(photo.naturalHeight * scale));
    const ctx = ctx2d(canvas);
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(photo, 0, 0, canvas.width, canvas.height);
    const doc = await PDFDocument.create();
    const jpg = await toBlob(canvas, JPEG_SRC);
    const img = await doc.embedJpg(await jpg.arrayBuffer());
    const { width, height } = img.scale(841.89 / Math.max(img.width, img.height));
    doc.addPage([width, height]).drawImage(img, { x: 0, y: 0, width, height });
    post({ type: "scanned", sign: true, title, pages: 1, b64: await doc.saveAsBase64() });
  } catch {
    post({ type: "signError", message: "Couldn’t read this image. Try a JPEG or PNG." });
  }
}

// ── the app talks to the page ───────────────────────────────────────────────────────────────────────────────────────
window.officeLoad = (o = {}) => {
  native = !!o.native;
  $("uploadSub").textContent = native ? "From your gallery" : "Pick images or drop them here";
  window.officeTheme(o);
  if (!loaded) {
    loaded = true;
    if (!$("title").value) $("title").value = defaultTitle();
  }
};
window.officeTheme = (o) => document.documentElement.classList.toggle("dark", !!o?.dark);
window.addEventListener("message", (ev) => {
  let m;
  try { m = typeof ev.data === "string" ? JSON.parse(ev.data) : ev.data; } catch { return; }
  if (!m || typeof m !== "object") return;
  if (m.office === "load") window.officeLoad(m);
  else if (m.office === "signDocument" && (m.image instanceof Blob || /^data:image\//.test(m.image))) {
    void prepareSignatureDocument(m.image, m.title);
  }
  else if (m.office === "theme") window.officeTheme(m);
  else if (m.office === "images") { const list = (m.images || []).filter((s) => typeof s === "string" && s.startsWith("data:image")); if (list.length) takeImages(list); }
  else if (m.office === "saveResult") window.officeSaveResult(m);
  else if (m.office === "recent") showRecent(m.items);
});
let resizeTimer = null;
window.addEventListener("resize", () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(layoutCrop, 150); });
document.addEventListener("visibilitychange", () => { if (document.hidden && document.body.dataset.view === "camera") homeView(); });
window.addEventListener("error", (e) => post({ type: "error", message: String(e?.message ?? e) }));

$("title").value = defaultTitle();
renderGrid();
saveBtn("Save PDF", true);
setView("start");
post({ type: "ready" });
