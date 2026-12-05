// Builds the editor pages into backend/public/office (served by the API at /office-editor/…, so the phone app can open them).
import { build } from "esbuild";
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "backend", "public", "office");
mkdirSync(out, { recursive: true });
await build({
  entryPoints: { sheet: join(here, "src", "sheet.js"), pdf: join(here, "src", "pdf.js"), scan: join(here, "src", "scan.js") },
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
copyFileSync(join(here, "src", "pdf.html"), join(out, "pdf.html"));
copyFileSync(join(here, "src", "scan.html"), join(out, "scan.html"));
// pdf.js draws pages in a worker of its own
copyFileSync(join(here, "node_modules", "pdfjs-dist", "legacy", "build", "pdf.worker.min.mjs"), join(out, "pdf.worker.min.mjs"));
console.log("built →", out);
