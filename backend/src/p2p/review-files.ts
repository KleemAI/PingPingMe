import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, realpathSync, statSync } from "node:fs";
import { env } from "../config/env";
import { isAbsolute, join, sep } from "node:path";
import { badRequest } from "../common/errors";

export const MAX_REVIEW_SIZE = 5 * 1024 * 1024;
export type Evidence = { identity?: Express.Multer.File[]; statement?: Express.Multer.File[] };

// Keep a separate random key for this local development API. Never use a demo JWT secret.
// The key is outside both the static directory and the database.
function documentKey(create: boolean) {
  if (env.isProd) {
    const keyPath = process.env.P2P_REVIEW_KEY_FILE;
    if (!keyPath || !isAbsolute(keyPath)) throw new Error("Set an absolute P2P_REVIEW_KEY_FILE outside the release directory");
    const path = realpathSync(keyPath);
    const stat = statSync(path);
    if (path.startsWith(realpathSync(join(__dirname, "../..")) + sep) || !stat.isFile() || (stat.mode & 0o027)) {
      throw new Error("Store the review key outside the release, readable only by the owner and service group");
    }
    const bytes = readFileSync(path);
    if (bytes.length !== 32) throw new Error("P2P_REVIEW_KEY_FILE must contain exactly 32 bytes");
    return bytes;
  }
  const path = join(__dirname, "../../.seller-review.key");
  if (create) {
    try { writeFileSync(path, randomBytes(32), { flag: "wx", mode: 0o600 }); }
    catch (e) { if (e.code !== "EEXIST") throw e; }
  }
  return readFileSync(path);
}

export function checkReviewKey() {
  if (env.isProd) documentKey(false);
}

function format(file: Express.Multer.File) {
  const b = file.buffer;
  if (!b?.length || b.length > MAX_REVIEW_SIZE) throw badRequest("Each file must be between 1 byte and 5 MB");
  if (b.subarray(0, 5).toString() === "%PDF-" && b.subarray(-1024).includes("%%EOF")) return "pdf";
  if (b.subarray(0, 8).toString("hex") === "89504e470d0a1a0a" && b.subarray(-12).includes("IEND")) return "png";
  if (b.subarray(0, 3).toString("hex") === "ffd8ff" && b.subarray(-2).toString("hex") === "ffd9") return "jpg";
  throw badRequest("Choose a valid PDF, JPG or PNG file");
}

// These checks only constrain the upload format. The document contents are reviewed by an admin.
export function sealEvidence(id: string, files: Evidence) {
  if (files.identity?.length !== 1 || ![1, 3].includes(files.statement?.length ?? 0)) {
    throw badRequest("Include one ID and either one combined statement or three monthly statements");
  }
  const parts = [...files.identity, ...files.statement!];
  const formats = parts.map(format);
  const key = documentKey(true);
  return parts.map(({ buffer }, slot) => {
    if (parts.slice(0, slot).some(f => f.buffer.equals(buffer))) throw badRequest("Select a different file for each document");
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(Buffer.from([id, slot, formats[slot]].join("/")));
    const body = Buffer.concat([cipher.update(buffer), cipher.final()]);
    return { slot, ext: formats[slot], data: Buffer.concat([iv, cipher.getAuthTag(), body]) };
  });
}

export function openEvidence(id: string, slot: number, ext: string, data: Buffer) {
  const cipher = createDecipheriv("aes-256-gcm", documentKey(false), data.subarray(0, 12));
  cipher.setAAD(Buffer.from([id, slot, ext].join("/")));
  cipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]);
}
