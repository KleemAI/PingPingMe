import { NextResponse } from "next/server";
import fs from "node:fs";
import path from "node:path";
import { currentUser, HttpError } from "@/lib/server/auth";
import { mutate, newId, UPLOAD_DIR } from "@/lib/server/db";
import { handle } from "@/lib/server/http";

const MAX = 10 * 1024 * 1024;
const ALLOWED = ["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf", "video/mp4", "audio/mpeg", "audio/ogg", "text/plain", "text/csv",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"];

/** A photo's blurred preview and real size (not for gifs); anything wrong is just left out. */
function photoInfo(mime: string, form: FormData) {
  if (!mime.startsWith("image/") || mime === "image/gif" || mime === "image/svg+xml") return {};
  const preview = form.get("preview");
  const side = (v: FormDataEntryValue | null) => { const n = Number(v); return typeof v === "string" && v !== "" && Number.isInteger(n) && n >= 1 && n <= 20000 ? n : 0; };
  const w = side(form.get("w")), h = side(form.get("h"));
  return {
    ...(typeof preview === "string" && preview.length <= 1500 && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(preview) ? { preview } : {}),
    ...(w && h ? { w, h } : {}),
  };
}

export async function POST(req: Request) {
  return handle(async () => {
    const user = await currentUser();
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw new HttpError(400, "No file");
    if (file.size > MAX) throw new HttpError(413, "File is larger than 10 MB");
    if (!ALLOWED.includes(file.type)) throw new HttpError(415, `File type not allowed (${file.type || "unknown"})`);
    const id = newId("f");
    const safeName = file.name.replace(/[^\w.\- ]+/g, "_").slice(0, 120);
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    const p = path.join(UPLOAD_DIR, id); // stored outside /public — served only through a permission check
    fs.writeFileSync(p, Buffer.from(await file.arrayBuffer()));
    const info = photoInfo(file.type, form);
    await mutate((db) => { db.files.push({ id, name: safeName, size: file.size, mime: file.type, ...info, path: id, uploadedBy: user.id, at: Date.now() }); });
    return NextResponse.json({ id, name: safeName, size: file.size, mime: file.type, ...info });
  });
}
