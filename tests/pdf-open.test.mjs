import { test } from "node:test";
import assert from "node:assert/strict";
import { browserPdf, canSharePdf, isPdf, openBrowserPdf, pdfName } from "../mobile/src/shared/pdf.ts";

const sample = () => new Response("%PDF-1.7\n%%EOF", { headers: { "Content-Type": "application/pdf" } });

test("PDF actions apply to PDFs and generic PDF attachments, not other media", () => {
  assert.ok(isPdf({ mime: "Application/PDF; charset=binary", name: "invoice" }));
  assert.ok(isPdf({ mime: "application/octet-stream", name: "invoice.PDF" }));
  assert.ok(!isPdf({ mime: "image/png", name: "photo.pdf" }));
  assert.ok(!isPdf({ mime: "text/plain", name: "invoice.pdf.txt" }));
  assert.equal(pdfName("Final invoice.PDF"), "Final invoice.pdf");
  assert.doesNotMatch(pdfName("../bank\\report.pdf"), /[\\/]/);
});

test("web passes only a named file to the device picker", async t => {
  const file = await browserPdf(sample(), "Test statement", true);
  assert.equal(file.name, "Test statement.pdf");
  assert.equal(file.type, "application/pdf");
  assert.equal(await file.text(), "%PDF-1.7\n%%EOF");
  t.after(() => { delete navigator.share; delete navigator.canShare; });
  assert.equal(canSharePdf(file), false);
  navigator.share = async () => {};
  navigator.canShare = data => {
    assert.deepEqual(Object.keys(data), ["files"]);
    assert.equal(data.files[0], file);
    return true;
  };
  assert.equal(canSharePdf(file), true);
});

test("a failed response, a sign-in page or an invalid private file cannot be handed off", async () => {
  await assert.rejects(browserPdf(new Response("", { status: 403 }), "Proof.pdf"));
  await assert.rejects(browserPdf(new Response("<html>Sign in</html>"), "chat.pdf"));
  await assert.rejects(browserPdf(new Response("%PDF-1.7"), "ID.pdf", true));
  const large = new Blob(["%PDF-", new Uint8Array(5 * 1024 * 1024)], { type: "application/pdf" });
  await assert.rejects(browserPdf(new Response(large), "ID.pdf", true));
});

test("browser view and download use revocable file URLs, including for decrypted attachments", async t => {
  const blobUrl = URL.createObjectURL(await sample().blob());
  t.after(() => URL.revokeObjectURL(blobUrl));
  const file = await browserPdf(await fetch(blobUrl, { cache: "no-store", redirect: "error" }), "invoice.pdf");
  const clicks = [];
  globalThis.document = {
    body: { appendChild() {} },
    createElement: () => ({ click() { clicks.push(this); }, remove() {} }),
  };
  t.after(() => { delete globalThis.document; });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  openBrowserPdf(file, false);
  openBrowserPdf(file, true);
  assert.equal(clicks[0].target, "_blank");
  assert.equal(clicks[0].rel, "noopener noreferrer");
  assert.equal(clicks[1].download, "invoice.pdf");
  for (const link of clicks) assert.match(link.href, /^blob:/);
  t.mock.timers.tick(60_000);
  for (const link of clicks) await assert.rejects(fetch(link.href));
});
