import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Development only. The browser and WebView only load files from the local API.
const vendor = fileURLToPath(new URL("../public/p2p-camera/vendor/", import.meta.url));
const library = dirname(createRequire(import.meta.url).resolve("@mediapipe/tasks-vision"));
const source = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";
const expected = "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff";
const file = join(vendor, "face_landmarker.task");
let bytes = await readFile(process.argv[2] ?? file).catch(() => undefined);
if (!bytes) {
  const res = await fetch(source);
  if (!res.ok) throw new Error("Could not download the face model (" + res.status + ")");
  bytes = Buffer.from(await res.arrayBuffer());
}
if (createHash("sha256").update(bytes).digest("hex") !== expected) throw new Error("Unexpected face model checksum");
await mkdir(join(vendor, "wasm"), { recursive: true });
await writeFile(file, bytes);
for (const asset of ["vision_bundle.mjs", ...["internal", "nosimd_internal"].flatMap(suffix =>
  ["js", "wasm"].map(ext => "wasm/vision_wasm_" + suffix + "." + ext))]) {
  await copyFile(join(library, asset), join(vendor, asset));
}
console.log("Local camera assets ready");
