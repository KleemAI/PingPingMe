// Builds the editor pages into backend/public/office (served by the API at /office/…, so the phone app can open them).
import { build } from "esbuild";
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "backend", "public", "office");
mkdirSync(out, { recursive: true });
await build({
  entryPoints: { sheet: join(here, "src", "sheet.js") },
  outdir: out,
  bundle: true,
  minify: true,
  format: "iife",
  target: ["chrome90", "safari15"],
  define: { "process.env.NODE_ENV": '"production"' },
  loader: { ".woff": "dataurl", ".woff2": "dataurl", ".ttf": "dataurl", ".svg": "dataurl", ".png": "dataurl" },
  legalComments: "none",
  logLevel: "warning",
});
copyFileSync(join(here, "src", "sheet.html"), join(out, "sheet.html"));
console.log("built →", out);
