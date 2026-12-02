import { docToHtml, pptToDeck, xlsToWorkbook } from "./office-legacy";

/**
 * Reads one old Office file (.doc / .xls / .ppt) in a child process of its own (see office-legacy.ts runLegacy):
 * a broken or crafted file that makes a parser loop or run out of memory ends this process, never the API.
 */
type Job = { kind: "doc" | "sheet" | "slides"; data: Uint8Array; name: string };

process.once("message", async (job: Job) => {
  const buf = Buffer.from(job.data);
  try {
    const out = job.kind === "doc" ? await docToHtml(buf) : job.kind === "sheet" ? JSON.stringify(xlsToWorkbook(buf, job.name)) : JSON.stringify(pptToDeck(buf));
    process.send?.({ ok: true, out }, () => process.exit(0));
  } catch (e) {
    process.send?.({ ok: false, error: e instanceof Error ? e.message : String(e) }, () => process.exit(0));
  }
});
