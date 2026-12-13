// Pinned chats and chat folders (Telegram style), mark as unread and clear history — per person, saved on the server,
// sent with GET /state so the phone and the web show the same.
// WARNING: resets the database to the demo data first. Start the API (demo seed) first, then: npm run test:e2e
import { test } from "node:test";
import assert from "node:assert/strict";

const API = (process.env.API_URL ?? "http://localhost:4000") + "/api/v1";
const J = { "content-type": "application/json" };
const client = (token) => {
  const call = (path, init = {}) => fetch(API + path, { ...init, headers: { ...(init.headers ?? {}), authorization: `Bearer ${token}` } });
  return {
    call,
    get: async (path) => (await call(path)).json(),
    act: async (type, payload) => { const r = await call("/actions", { method: "POST", headers: J, body: JSON.stringify({ type, payload }) }); return { status: r.status, body: await r.json() }; },
  };
};
const login = async (email, password = "demo123") => client((await (await fetch(`${API}/auth/login`, { method: "POST", headers: J, body: JSON.stringify({ email, password }) })).json()).accessToken);
const ok = (r) => { assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.result; };
const state = async (c) => (await c.get("/state")).state;
const prefs = async (c) => (await state(c)).chatPrefs;
const pref = async (c, kind, id) => (await prefs(c)).chats.find((x) => x.kind === kind && x.id === id);

let rahul, rixit, rixitId, nisha, kiran, pmId, gid, convId;

test("setup", async () => {
  const admin = await login("nisha@company.in");
  await admin.call("/dev/reset", { method: "POST" });
  const b = await (await fetch(`${API}/auth/signup`, { method: "POST", headers: J, body: JSON.stringify({ name: "Rixit Shah", email: `rixit.f.${Date.now()}@example.in`, password: "secret123" }) })).json();
  rixit = client(b.accessToken);
  rixitId = b.user.id;
  rahul = await login("rahul@example.in");
  await rahul.get("/state");
  nisha = await login("nisha@company.in");
  kiran = await login("kiran@techhub.in");
  pmId = ok(await rahul.act("pm.send", { userId: rixitId, text: "hello" }));
  gid = ok(await rahul.act("group.create", { name: "Folders", memberIds: [rixitId] })).id;
  convId = (await state(nisha)).db.conversations[0].id;
});

test("customers, team and resellers have separate chat list settings", async () => {
  assert.deepEqual(await prefs(rahul), { folders: [], chats: [] });
  assert.deepEqual(await prefs(nisha), { folders: [], chats: [] });
  assert.deepEqual(await prefs(kiran), { folders: [], chats: [] });
  ok(await kiran.act("folder.save", { name: "Work" }));
  assert.equal((await prefs(kiran)).folders[0].name, "Work");
  assert.deepEqual((await prefs(rahul)).folders, []);
});

test("pin: only your own chats, newest pin first, unpin; nobody else sees it", async () => {
  assert.equal((await rahul.act("chat.pin", { kind: "pm", id: "pc_nope", on: true })).status, 404, "not a chat");
  assert.equal((await rahul.act("chat.pin", { kind: "conv", id: convId, on: true })).status, 404, "the inbox is the team's");
  assert.equal((await rahul.act("chat.pin", { kind: "fax", id: pmId, on: true })).status, 400, "kind");
  assert.equal((await nisha.act("chat.pin", { kind: "pm", id: pmId, on: true })).status, 404, "someone else's personal chat");
  ok(await rahul.act("chat.pin", { kind: "pm", id: pmId, on: true }));
  ok(await rahul.act("chat.pin", { kind: "group", id: gid, on: true }));
  ok(await nisha.act("chat.pin", { kind: "conv", id: convId, on: true }));
  const p = await pref(rahul, "pm", pmId);
  assert.ok(p.pinnedAt > 0);
  assert.ok((await pref(rahul, "group", gid)).pinnedAt >= p.pinnedAt);
  assert.equal(await pref(rixit, "pm", pmId), undefined, "the other person doesn't see your pins");
  ok(await rahul.act("chat.pin", { kind: "group", id: gid, on: false }));
  assert.equal(await pref(rahul, "group", gid), undefined, "an empty row goes away");
  ok(await nisha.act("chat.pin", { kind: "conv", id: convId, on: false }));
});

test("pin: at most 15 chats", async () => {
  const limit = 15;
  const groupId = ok(await nisha.act("group.create", { name: "Pin limit", memberIds: [rixitId] })).id;
  const conversations = (await state(nisha)).db.conversations.slice(0, limit);
  const chats = [{ kind: "group", id: groupId }, ...conversations.map(({ id }) => ({ kind: "conv", id }))];
  while (chats.length <= limit) {
    const id = ok(await nisha.act("group.create", { name: `Pin ${chats.length}`, memberIds: [rixitId] })).id;
    chats.push({ kind: "group", id });
  }
  for (const c of chats.slice(0, limit)) ok(await nisha.act("chat.pin", { ...c, on: true }));
  const r = await nisha.act("chat.pin", { ...chats[limit], on: true });
  assert.equal(r.status, 409, "the 16th");
  assert.match(r.body.error, /15/);
  // a pinned group you left no longer counts
  ok(await nisha.act("group.leave", { groupId }));
  ok(await nisha.act("chat.pin", { ...chats[limit], on: true }));
  for (const c of chats.slice(1)) ok(await nisha.act("chat.pin", { ...c, on: false }));
});

test("folders: name 1–24 characters, no doubles, at most 50; rename; only yours", async () => {
  assert.equal((await rahul.act("folder.save", { name: "" })).status, 400, "empty");
  assert.equal((await rahul.act("folder.save", { name: "x".repeat(25) })).status, 400, "too long");
  assert.equal((await rahul.act("folder.save", { name: "All" })).status, 400, "All is the built-in tab");
  const work = ok(await rahul.act("folder.save", { name: "  Work  " }));
  assert.equal((await rahul.act("folder.save", { name: "work" })).status, 409, "same name");
  ok(await rahul.act("folder.save", { id: work, name: "Office" }));
  assert.deepEqual((await prefs(rahul)).folders, [{ id: work, name: "Office" }]);
  assert.equal((await rixit.act("folder.save", { id: work, name: "Mine" })).status, 404, "someone else's folder");
  assert.equal((await rixit.act("folder.delete", { id: work })).status, 404);
  for (let i = 2; i <= 50; i++) ok(await rahul.act("folder.save", { name: `F${i}` }));
  assert.equal((await rahul.act("folder.save", { name: "F51" })).status, 409, "at most 50");
  for (const f of (await prefs(rahul)).folders.filter((f) => f.id !== work)) ok(await rahul.act("folder.delete", { id: f.id }));
  assert.equal((await prefs(rixit)).folders.length, 0);
});

test("chats in folders: add, remove, only your own chats and folders; deleting a folder keeps the chats", async () => {
  const work = (await prefs(rahul)).folders[0].id;
  const rixitFolder = ok(await rixit.act("folder.save", { name: "Rixit's" }));
  assert.equal((await rahul.act("chat.folder", { kind: "pm", id: pmId, folderId: rixitFolder, on: true })).status, 404, "their folder");
  assert.equal((await rahul.act("chat.folder", { kind: "conv", id: convId, folderId: work, on: true })).status, 404, "not your chat");
  ok(await rahul.act("chat.folder", { kind: "pm", id: pmId, folderId: work, on: true }));
  ok(await rahul.act("chat.folder", { kind: "group", id: gid, folderId: work, on: true }));
  ok(await rahul.act("chat.folder", { kind: "group", id: gid, folderId: work, on: true })); // twice = once
  assert.deepEqual((await pref(rahul, "group", gid)).folders, [work]);
  ok(await rahul.act("chat.folder", { kind: "group", id: gid, folderId: work, on: false }));
  assert.equal(await pref(rahul, "group", gid), undefined);
  ok(await rahul.act("folder.delete", { id: work }));
  const left = await pref(rahul, "pm", pmId);
  assert.ok(left.pinnedAt && !left.folders, "the folder went; the chat stays pinned, in no folder");
  assert.ok((await rahul.get("/people")).chats.some((c) => c.id === pmId), "the chat itself is still there");
  ok(await rixit.act("folder.delete", { id: rixitFolder }));
});

test("mark as unread: a flag only you see, taken off again", async () => {
  ok(await rixit.act("chat.unread", { kind: "pm", id: pmId, on: true }));
  assert.equal((await pref(rixit, "pm", pmId)).unread, true);
  assert.equal((await pref(rahul, "pm", pmId))?.unread, undefined);
  ok(await rixit.act("chat.unread", { kind: "pm", id: pmId, on: false }));
  assert.equal(await pref(rixit, "pm", pmId), undefined);
});

test("clear history: gone for you only, new messages still come; not for inbox chats", async () => {
  ok(await rahul.act("group.send", { groupId: gid, text: "before" }));
  ok(await rixit.act("chat.clear", { kind: "pm", id: pmId }));
  ok(await rixit.act("chat.clear", { kind: "group", id: gid }));
  const mine = await rixit.get("/people");
  assert.equal(mine.chats.find((c) => c.id === pmId).messages.length, 0, "personal chat cleared");
  assert.equal(mine.chats.find((c) => c.id === pmId).unread, 0);
  assert.ok(!mine.groups.find((g) => g.id === gid).messages.some((m) => m.text === "before"), "group cleared");
  const theirs = await rahul.get("/people");
  assert.ok(theirs.chats.find((c) => c.id === pmId).messages.some((m) => m.text === "hello"), "the other person keeps theirs");
  await new Promise((r) => setTimeout(r, 20));
  ok(await rahul.act("pm.send", { chatId: pmId, text: "after" }));
  const after = (await rixit.get("/people")).chats.find((c) => c.id === pmId);
  assert.deepEqual(after.messages.map((m) => m.text), ["after"]);
  assert.equal(after.unread, 1);
  assert.equal((await nisha.act("chat.clear", { kind: "conv", id: convId })).status, 400, "the inbox is the team's record");
  assert.equal((await nisha.act("chat.clear", { kind: "pm", id: pmId })).status, 404, "not your chat");
});
