// Office: your own files, saved on the server; the editor pages are served at /office-editor/….
// WARNING: resets the database to the demo data first. Start the API (demo seed) first, then: npm run test:e2e
import { test } from "node:test";
import assert from "node:assert/strict";

const BASE = process.env.API_URL ?? "http://localhost:4000";
const API = BASE + "/api/v1";
const J = { "content-type": "application/json" };
const client = (token) => {
  const call = (path, init = {}) => fetch(API + path, { ...init, headers: { ...(init.headers ?? {}), authorization: `Bearer ${token}` } });
  const send = async (method, path, body) => {
    const r = await call(path, body === undefined ? { method } : { method, headers: J, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  return { call, send };
};
const login = async (email, password = "demo123") => client((await (await fetch(`${API}/auth/login`, { method: "POST", headers: J, body: JSON.stringify({ email, password }) })).json()).accessToken);

let nisha, arjun, rahul;

test("setup", async () => {
  const admin = await login("nisha@company.in");
  await admin.call("/dev/reset", { method: "POST" });
  nisha = await login("nisha@company.in");
  arjun = await login("arjun@company.in");
  rahul = await login("rahul@example.in");
});

test("the editor page is served without signing in (it never sees a token)", async () => {
  const page = await fetch(`${BASE}/office-editor/sheet.html`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /sheet\.js/);
  assert.equal((await fetch(`${BASE}/office-editor/sheet.js`, { method: "HEAD" })).status, 200);
});

test("customers can save and replace their own scans; Office files stay private", async () => {
  const reseller = await login("kiran@techhub.in");
  assert.equal((await reseller.send("GET", "/office")).status, 403);
  assert.equal((await fetch(`${API}/office`)).status, 401);

  const upload = async (who, label) => {
    const content = `%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n% ${label}\ntrailer << /Root 1 0 R >>\n%%EOF`;
    const form = new FormData();
    form.append("file", new Blob([content], { type: "application/pdf" }), `${label}.pdf`);
    const response = await who.call("/files", { method: "POST", body: form });
    assert.equal(response.status, 200);
    return { id: (await response.json()).id, content };
  };

  const scan = await upload(rahul, "Customer scan");
  const imported = await rahul.send("POST", "/office/import", { fileId: scan.id });
  assert.equal(imported.status, 201);
  const doc = imported.body;
  assert.equal(doc.kind, "pdf");
  assert.ok((await rahul.send("GET", "/office")).body.some((f) => f.id === doc.id));
  assert.equal((await rahul.call(`/files/${scan.id}`)).status, 200);
  assert.equal((await nisha.call(`/files/${scan.id}`)).status, 404, "the scan upload is private from the team");
  assert.equal((await nisha.send("GET", `/office/${doc.id}`)).status, 404);
  assert.equal((await nisha.call(`/office/${doc.id}/export`)).status, 404);
  assert.ok(!(await nisha.send("GET", "/office")).body.some((f) => f.id === doc.id));

  const teamDoc = (await nisha.send("POST", "/office", { kind: "doc" })).body;
  assert.equal((await rahul.send("GET", `/office/${teamDoc.id}`)).status, 404);
  assert.ok(!(await rahul.send("GET", "/office")).body.some((f) => f.id === teamDoc.id));
  const foreign = await upload(nisha, "Team PDF");
  assert.equal((await rahul.send("POST", "/office/import", { fileId: foreign.id })).status, 404);
  assert.equal((await rahul.send("POST", `/office/${doc.id}/pdf`, { fileId: foreign.id })).status, 404);
  assert.equal((await nisha.send("POST", `/office/${doc.id}/pdf`, { fileId: foreign.id })).status, 404);

  const signed = await upload(rahul, "Customer edited scan");
  const saved = await rahul.send("POST", `/office/${doc.id}/pdf`, { fileId: signed.id, base: doc.updatedAt });
  assert.equal(saved.status, 200);
  assert.equal((await rahul.call(`/office/${doc.id}/export`)).status, 200);
  assert.equal(await (await rahul.call(`/files/${signed.id}`)).text(), signed.content);
  assert.equal((await nisha.call(`/files/${signed.id}`)).status, 404);
  assert.equal((await rahul.send("DELETE", `/office/${doc.id}`)).status, 200);

  const teamPdf = (await nisha.send("POST", "/office/import", { fileId: foreign.id })).body;
  await nisha.send("DELETE", `/office/${teamPdf.id}`);
  await nisha.send("DELETE", `/office/${teamDoc.id}`);
});

test("create, save, rename, list (newest change first), delete", async () => {
  assert.equal((await nisha.send("POST", "/office", { kind: "pptx" })).status, 400, "kind");
  const doc = (await nisha.send("POST", "/office", { kind: "doc" })).body;
  assert.equal(doc.title, "Untitled document");
  assert.equal(doc.content, "");
  const sheet = (await nisha.send("POST", "/office", { kind: "sheet", title: "  Price   list " })).body;
  assert.equal(sheet.title, "Price list", "spaces tidied");

  const saved = await nisha.send("PUT", `/office/${doc.id}`, { content: "<div>Hello</div>" });
  assert.equal(saved.status, 200);
  assert.ok(saved.body.updatedAt > doc.updatedAt);
  assert.equal((await nisha.send("GET", `/office/${doc.id}`)).body.content, "<div>Hello</div>");

  // a rename alone isn't an edit
  const before = (await nisha.send("GET", `/office/${doc.id}`)).body.updatedAt;
  const renamed = await nisha.send("PUT", `/office/${doc.id}`, { title: "Notes" });
  assert.equal(renamed.body.title, "Notes");
  assert.equal(renamed.body.updatedAt, before);
  assert.equal((await nisha.send("PUT", `/office/${doc.id}`, { title: "x".repeat(81) })).status, 400, "title too long");
  assert.equal((await nisha.send("PUT", `/office/${doc.id}`, { title: "   " })).body.title, "Untitled document", "empty name → default");

  const list = (await nisha.send("GET", "/office")).body;
  assert.deepEqual(list.map((f) => f.id), [doc.id, sheet.id], "the last edited first");
  assert.equal(list[0].content, undefined, "the list has no content");

  assert.equal((await nisha.send("DELETE", `/office/${sheet.id}`)).status, 200);
  assert.equal((await nisha.send("GET", `/office/${sheet.id}`)).status, 404);
  await nisha.send("DELETE", `/office/${doc.id}`);
});

test("a spreadsheet must be a workbook (JSON object); size limits", async () => {
  const s = (await nisha.send("POST", "/office", { kind: "sheet" })).body;
  assert.equal((await nisha.send("PUT", `/office/${s.id}`, { content: "not json" })).status, 400);
  assert.equal((await nisha.send("PUT", `/office/${s.id}`, { content: "[1,2]" })).status, 400);
  assert.equal((await nisha.send("PUT", `/office/${s.id}`, { content: 42 })).status, 400);
  const wb = { id: "wb", sheetOrder: ["s1"], sheets: { s1: { id: "s1", name: "Sheet1", cellData: { 0: { 0: { v: "Price" } }, 1: { 0: { v: 100 } } } } } };
  assert.equal((await nisha.send("PUT", `/office/${s.id}`, { content: JSON.stringify(wb) })).status, 200);
  assert.deepEqual(JSON.parse((await nisha.send("GET", `/office/${s.id}`)).body.content), wb);
  const big = JSON.stringify({ pad: "x".repeat(4 * 1024 * 1024) });
  assert.equal((await nisha.send("PUT", `/office/${s.id}`, { content: big })).status, 413, "over 4 MB");
  const d = (await nisha.send("POST", "/office", { kind: "doc" })).body;
  assert.equal((await nisha.send("PUT", `/office/${d.id}`, { content: "x".repeat(1024 * 1024 + 1) })).status, 413, "a document over 1 MB");
  await nisha.send("DELETE", `/office/${s.id}`);
  await nisha.send("DELETE", `/office/${d.id}`);
});

test("only yours: someone else's file is not found", async () => {
  const mine = (await nisha.send("POST", "/office", { kind: "doc", content: "<div>secret</div>" })).body;
  assert.equal((await arjun.send("GET", `/office/${mine.id}`)).status, 404);
  assert.equal((await arjun.send("PUT", `/office/${mine.id}`, { content: "x" })).status, 404);
  assert.equal((await arjun.send("DELETE", `/office/${mine.id}`)).status, 404);
  assert.ok(!(await arjun.send("GET", "/office")).body.some((f) => f.id === mine.id));
  assert.equal((await nisha.send("GET", `/office/${mine.id}`)).body.content, "<div>secret</div>", "untouched");
  await nisha.send("DELETE", `/office/${mine.id}`);
});

test("a save over a newer copy (another phone or tab) is refused", async () => {
  const d = (await nisha.send("POST", "/office", { kind: "doc" })).body;
  const a = await nisha.send("PUT", `/office/${d.id}`, { content: "<div>phone</div>", base: d.updatedAt });
  assert.equal(a.status, 200);
  assert.equal((await nisha.send("PUT", `/office/${d.id}`, { content: "<div>old tab</div>", base: d.updatedAt })).status, 409);
  assert.equal((await nisha.send("PUT", `/office/${d.id}`, { content: "<div>next</div>", base: a.body.updatedAt })).status, 200);
  assert.equal((await nisha.send("PUT", `/office/${d.id}`, { title: "Renamed", base: 1 })).status, 200, "a rename alone is never refused");
  assert.equal((await nisha.send("GET", `/office/${d.id}`)).body.content, "<div>next</div>");
  await nisha.send("DELETE", `/office/${d.id}`);
});

test("presentations: JSON slides, named 'Untitled presentation'", async () => {
  const p = (await nisha.send("POST", "/office", { kind: "slides" })).body;
  assert.equal(p.title, "Untitled presentation");
  assert.equal((await nisha.send("PUT", `/office/${p.id}`, { content: "not json" })).status, 400);
  const deck = { v: 1, slides: [{ id: "s1", layout: "title", title: "Hello", body: "", theme: 1 }] };
  assert.equal((await nisha.send("PUT", `/office/${p.id}`, { content: JSON.stringify(deck) })).status, 200);
  assert.deepEqual(JSON.parse((await nisha.send("GET", `/office/${p.id}`)).body.content), deck);
  await nisha.send("DELETE", `/office/${p.id}`);
});

test("PDFs: only your own uploaded PDF, once; shown, not edited; deleting it frees the file", async () => {
  const pdf = "%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF";
  const fd = new FormData();
  fd.append("file", new Blob([pdf], { type: "application/pdf" }), "Price list.pdf");
  const up = await (await nisha.call("/files", { method: "POST", body: fd })).json();
  const png = new FormData();
  png.append("file", new Blob([Buffer.from("89504e470d0a1a0a0000000d49484452", "hex")], { type: "image/png" }), "x.png");
  const img = await (await nisha.call("/files", { method: "POST", body: png })).json();

  assert.equal((await arjun.send("POST", "/office", { kind: "pdf", fileId: up.id })).status, 404, "someone else's upload");
  assert.equal((await nisha.send("POST", "/office", { kind: "pdf", fileId: img.id })).status, 400, "not a PDF");
  const d = (await nisha.send("POST", "/office", { kind: "pdf", fileId: up.id })).body;
  assert.equal(d.title, "Price list", "named after the file");
  assert.equal(d.size, pdf.length);
  assert.equal((await nisha.send("POST", "/office", { kind: "pdf", fileId: up.id })).status, 409, "already in Office");
  assert.equal((await nisha.send("PUT", `/office/${d.id}`, { content: "x" })).status, 400, "a PDF isn't edited");
  assert.equal((await nisha.send("PUT", `/office/${d.id}`, { title: "Prices" })).status, 200, "but it can be renamed");
  await nisha.send("DELETE", `/office/${d.id}`);
  assert.equal((await nisha.call(`/files/${up.id}`)).status, 404, "its upload is gone too");
});

test("Open file: Excel, CSV and text files become Office files; the upload is removed; others are refused", async () => {
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Prices");
  ws.addRow(["Item", "Qty", "Price", "Total"]);
  ws.addRow(["Boxes", 2, 150]);
  ws.getCell("D2").value = { formula: "B2*C2", result: 300 };
  ws.mergeCells("A4:D4");
  ws.getCell("A4").value = "Thank you";
  const send = async (name, type, data) => {
    const fd = new FormData();
    fd.append("file", new Blob([data], { type }), name);
    const up = await (await nisha.call("/files", { method: "POST", body: fd })).json();
    return { up, r: await nisha.send("POST", "/office/import", { fileId: up.id }) };
  };

  const x = await send("Price list.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", Buffer.from(await wb.xlsx.writeBuffer()));
  assert.equal(x.r.status, 201, JSON.stringify(x.r.body));
  assert.equal(x.r.body.kind, "sheet");
  assert.equal(x.r.body.title, "Price list");
  const sheet = JSON.parse(x.r.body.content).sheets.sheet1;
  assert.equal(sheet.name, "Prices");
  assert.deepEqual(sheet.cellData[1][3], { f: "=B2*C2", v: 300 });
  assert.deepEqual(sheet.cellData[3], { 0: { v: "Thank you" } }, "a merged block keeps one value");
  assert.deepEqual(sheet.mergeData, [{ startRow: 3, endRow: 3, startColumn: 0, endColumn: 3 }]);
  assert.equal((await nisha.call(`/files/${x.up.id}`)).status, 404, "the upload is gone");

  const c = await send("Contacts.csv", "text/csv", 'Name,Phone\n"Shah, Rixit",0987654321\n');
  assert.equal(c.r.body.kind, "sheet");
  assert.deepEqual(JSON.parse(c.r.body.content).sheets.sheet1.cellData[1], { 0: { v: "Shah, Rixit" }, 1: { v: "0987654321" } }, "quoted commas and leading zeros kept");

  const t = await send("notes.txt", "text/plain", "Line <1>\n\nLine 2");
  assert.equal(t.r.body.kind, "doc");
  assert.equal(t.r.body.content, "<div>Line &lt;1&gt;</div><div><br></div><div>Line 2</div>");

  const img = await send("x.png", "image/png", Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"));
  assert.equal(img.r.status, 400, "a picture isn't an Office file");
  assert.equal((await arjun.send("POST", "/office/import", { fileId: c.up.id })).status, 404, "someone else's upload");

  for (const d of [x.r.body, c.r.body, t.r.body]) await nisha.send("DELETE", `/office/${d.id}`);
});

test("Download: Word / Excel / PowerPoint files that open again; a PDF as itself", async () => {
  const { default: ExcelJS } = await import("exceljs");
  const { default: JSZip } = await import("jszip");
  const { default: mammoth } = await import("mammoth");
  const doc = (await nisha.send("POST", "/office", { kind: "doc", title: "Notes", content: "<h1>Hello</h1><div>Line <b>two</b></div><div class=\"ck\">Task</div>" })).body;
  const r1 = await nisha.call(`/office/${doc.id}/export`);
  assert.equal(r1.status, 200);
  assert.match(r1.headers.get("content-disposition"), /Notes\.docx/);
  const text = (await mammoth.extractRawText({ buffer: Buffer.from(await r1.arrayBuffer()) })).value;
  assert.match(text, /Hello/); assert.match(text, /Line two/); assert.match(text, /☐ Task/);

  const wb = { sheetOrder: ["s1"], sheets: { s1: { id: "s1", name: "Prices", cellData: { 0: { 0: { v: "Item", s: { bl: 1 } } }, 1: { 0: { v: 2 }, 1: { v: 3 }, 2: { f: "=A2*B2", v: 6 } } }, mergeData: [] } } };
  const sheet = (await nisha.send("POST", "/office", { kind: "sheet", title: "Book", content: JSON.stringify(wb) })).body;
  const r2 = await nisha.call(`/office/${sheet.id}/export`);
  const x = new ExcelJS.Workbook();
  await x.xlsx.load(Buffer.from(await r2.arrayBuffer()));
  assert.equal(x.worksheets[0].name, "Prices");
  assert.equal(x.worksheets[0].getCell("C2").formula, "A2*B2");
  assert.equal(x.worksheets[0].getCell("A1").font.bold, true);

  const deck = { v: 1, slides: [{ id: "a", layout: "title", title: "Hi", body: "", theme: 1 }, { id: "b", layout: "content", title: "Points", body: "One\nTwo", theme: 0 }] };
  const slides = (await nisha.send("POST", "/office", { kind: "slides", title: "Deck", content: JSON.stringify(deck) })).body;
  const r3 = await nisha.call(`/office/${slides.id}/export`);
  const zip = await JSZip.loadAsync(Buffer.from(await r3.arrayBuffer()));
  assert.equal(Object.keys(zip.files).filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f)).length, 2);

  assert.equal((await arjun.call(`/office/${doc.id}/export`)).status, 404, "only yours");
  for (const d of [doc, sheet, slides]) await nisha.send("DELETE", `/office/${d.id}`);
});

test("Edited PDF: the new upload takes the old one's place (only your own PDF; not over a newer copy)", async () => {
  const pdf = (n) => `%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n% ${n}\ntrailer << /Root 1 0 R >>\n%%EOF`;
  const up = async (n) => { const fd = new FormData(); fd.append("file", new Blob([pdf(n)], { type: "application/pdf" }), `${n}.pdf`); return (await (await nisha.call("/files", { method: "POST", body: fd })).json()).id; };
  const first = await up("first");
  const d = (await nisha.send("POST", "/office", { kind: "pdf", fileId: first })).body;
  const stale = await up("stale");
  assert.equal((await nisha.send("POST", `/office/${d.id}/pdf`, { fileId: stale, base: d.updatedAt - 1 })).status, 409, "changed since");
  assert.equal((await nisha.call(`/files/${stale}`)).status, 404, "rejected upload is cleaned up");
  const second = await up("second");
  const r = await nisha.send("POST", `/office/${d.id}/pdf`, { fileId: second, base: d.updatedAt });
  assert.equal(r.status, 200);
  assert.equal(JSON.parse((await nisha.send("GET", `/office/${d.id}`)).body.content).fileId, second);
  assert.equal((await nisha.call(`/files/${first}`)).status, 404, "the old file is gone");
  assert.equal((await arjun.send("POST", `/office/${d.id}/pdf`, { fileId: second })).status, 404);
  await nisha.send("DELETE", `/office/${d.id}`);
});
