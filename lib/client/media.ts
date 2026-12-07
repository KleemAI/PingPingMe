/** Like Instagram: photos at most 1080 px wide (and 1920 px tall), JPEG quality 75 %. Videos are compressed on the server. */
const MAX_W = 1080;
const MAX_H = 1920;
const QUALITY = 0.75;
const SKIP_UNDER = 200 * 1024;
/** The blurred stand-in: at most 24 px on its longest side, and dropped if the data URL gets longer than this. */
const PREVIEW_PX = 24;
const PREVIEW_MAX = 1500;

/** A tiny stand-in for a photo (shown blurred while the real one loads) and the photo's real size in pixels. */
export type PhotoPreview = { preview: string; w: number; h: number };

/** Photos only: GIFs and SVGs are left alone (and get no preview). */
export function isPhoto(type: string) {
  const t = type.toLowerCase();
  return t.startsWith("image/") && t !== "image/gif" && t !== "image/svg+xml";
}

/** The tiny JPEG data URL of an image already decoded. null if the browser can't make one or it's too long. */
function previewOf(src: CanvasImageSource, w: number, h: number): string | null {
  try {
    const scale = PREVIEW_PX / Math.max(w, h);
    const pw = Math.max(1, Math.round(w * scale));
    const ph = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement("canvas");
    canvas.width = pw;
    canvas.height = ph;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, pw, ph);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(src, 0, 0, pw, ph);
    const url = canvas.toDataURL("image/jpeg", 0.5);
    return url.startsWith("data:image/jpeg;base64,") && url.length <= PREVIEW_MAX ? url : null;
  } catch {
    return null;
  }
}

/**
 * Makes a photo small in the browser before it is uploaded, and its blurred stand-in from the same decode. GIFs, SVGs and
 * non-photos are left alone, and so is anything that doesn't get smaller. No preview if the browser can't decode it.
 */
export async function preparePhoto(f: File): Promise<{ file: File; preview?: PhotoPreview }> {
  if (!isPhoto(f.type)) return { file: f };
  let bmp: ImageBitmap | null = null;
  try {
    bmp = await createImageBitmap(f);
    const ow = bmp.width, oh = bmp.height;
    if (!ow || !oh) return { file: f };
    const tiny = previewOf(bmp, ow, oh);
    const keep = (w: number, h: number) => ({ file: f, preview: tiny ? { preview: tiny, w, h } : undefined });
    const scale = Math.min(1, MAX_W / ow, MAX_H / oh);
    if (scale === 1 && f.size < SKIP_UNDER && f.type.toLowerCase() === "image/jpeg") return keep(ow, oh);
    const w = Math.round(ow * scale);
    const h = Math.round(oh * scale);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return keep(ow, oh);
    ctx.fillStyle = "#fff"; // transparent PNGs get a white background in JPEG
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bmp, 0, 0, w, h);
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", QUALITY));
    if (!blob || blob.size >= f.size) return keep(ow, oh);
    const file = new File([blob], f.name.replace(/\.[^.]*$/, "") + ".jpg", { type: "image/jpeg", lastModified: Date.now() });
    return { file, preview: tiny ? { preview: tiny, w, h } : undefined };
  } catch {
    return { file: f };
  } finally {
    bmp?.close();
  }
}

/** Makes a photo small before it is uploaded (see preparePhoto). */
export async function shrinkPhoto(f: File): Promise<File> {
  return (await preparePhoto(f)).file;
}

/** The blurred stand-in for a photo, decoded here (forwarding a file into an encrypted chat). null if it isn't a photo. */
export async function makePreview(f: Blob): Promise<PhotoPreview | null> {
  if (!isPhoto(f.type)) return null;
  let bmp: ImageBitmap | null = null;
  try {
    bmp = await createImageBitmap(f);
    if (!bmp.width || !bmp.height) return null;
    const preview = previewOf(bmp, bmp.width, bmp.height);
    return preview ? { preview, w: bmp.width, h: bmp.height } : null;
  } catch {
    return null;
  } finally {
    bmp?.close();
  }
}
