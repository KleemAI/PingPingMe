// Office: your own documents and spreadsheets (team), saved on the server; the editor pages are served at /office/….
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
  const page = await fetch(`${BASE}/office/sheet.html`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /sheet\.js/);
  assert.equal((await fetch(`${BASE}/office/sheet.js`, { method: "HEAD" })).status, 200);
});

test("team only: customers have no Office", async () => {
  assert.equal((await rahul.send("GET", "/office")).status, 403);
  assert.equal((await rahul.send("POST", "/office", { kind: "doc" })).status, 403);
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
