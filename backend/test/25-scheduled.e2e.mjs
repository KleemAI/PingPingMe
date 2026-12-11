// Scheduled messages ("schedule send"): write now, the server sends it at the picked time through the chat's normal send
// (personal chats, groups, the inbox and the customer's chat with our team). Only the author sees it until then.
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
    rest: async (method, path, body) => { const r = await call(path, { method, headers: J, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json() }; },
    act: async (type, payload) => { const r = await call("/actions", { method: "POST", headers: J, body: JSON.stringify({ type, payload }) }); return { status: r.status, body: await r.json() }; },
  };
};
const login = async (email, password = "demo123") => client((await (await fetch(`${API}/auth/login`, { method: "POST", headers: J, body: JSON.stringify({ email, password }) })).json()).accessToken);
const ok = (r) => { assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.result; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** poll until fn() gives something truthy (or fail after `ms`) */
const waitFor = async (fn, ms, what) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) assert.fail(`timed out waiting for ${what}`);
    await sleep(500);
  }
};
const SOON = 16_000; // the earliest a message can be scheduled is 10 s ahead (plus time for the request on a slow database)

let rahul, rixit, rixitId, nisha, gid;
const pmWith = async (c, otherId) => (await c.get("/people")).chats.find((x) => x.with.id === otherId);
const mine = async (c, q = "") => (await c.get(`/scheduled${q}`)).scheduled;

test("setup", async () => {
  const admin = await login("nisha@company.in");
  await admin.call("/dev/reset", { method: "POST" });
  const b = await (await fetch(`${API}/auth/signup`, { method: "POST", headers: J, body: JSON.stringify({ name: "Rixit Shah", email: `rixit.s.${Date.now()}@example.in`, password: "secret123" }) })).json();
  rixit = client(b.accessToken);
  rixitId = b.user.id;
  rahul = await login("rahul@example.in");
  rahul.id = (await rahul.get("/auth/me")).id;
  await rahul.get("/state"); // links Rahul's account to his WhatsApp contact
  nisha = await login("nisha@company.in");
});

test("checks: a time in the future (10 s – 1 year), something to send, a chat you can write in", async () => {
  const at = Date.now() + 60_000;
  assert.equal((await rahul.act("scheduled.create", { kind: "pm", targetId: rixitId, text: "x", sendAt: Date.now() - 1000 })).status, 400, "past");
  assert.equal((await rahul.act("scheduled.create", { kind: "pm", targetId: rixitId, text: "x", sendAt: Date.now() + 400 * 86_400_000 })).status, 400, "too far");
  assert.equal((await rahul.act("scheduled.create", { kind: "pm", targetId: rixitId, text: "x", sendAt: Date.now() + 15 * 86_400_000 })).status, 400, "more than 14 days ahead");
  assert.equal((await rahul.act("scheduled.create", { kind: "pm", targetId: rixitId, text: "", sendAt: at })).status, 400, "empty");
  assert.equal((await rahul.act("scheduled.create", { kind: "fax", targetId: rixitId, text: "x", sendAt: at })).status, 400, "kind");
  assert.equal((await rahul.act("scheduled.create", { kind: "pm", targetId: "u_nobody", text: "x", sendAt: at })).status, 404, "person");
  assert.equal((await rahul.act("scheduled.create", { kind: "group", targetId: "g_nope", text: "x", sendAt: at })).status, 404, "not in the group");
  assert.equal((await rahul.act("scheduled.create", { kind: "conv", targetId: "cv1", text: "x", sendAt: at })).status, 403, "inbox is for the team");
  const kiran = await login("kiran@techhub.in");
  const resellerMessage = ok(await kiran.act("scheduled.create", { kind: "pm", targetId: rixitId, text: "x", sendAt: at }));
  ok(await kiran.act("scheduled.cancel", { id: resellerMessage }));
  assert.deepEqual(await mine(rahul), []);
});

test("personal chat: nobody sees it before its time, then it arrives on time like a normal message", async () => {
  const sendAt = Date.now() + SOON;
  const id = ok(await rahul.act("scheduled.create", { kind: "pm", targetId: rixitId, text: "Good morning (scheduled)", sendAt }));
  const list = await mine(rahul, `?kind=pm&target=${rixitId}`);
  assert.equal(list.length, 1);
  assert.equal(list[0].id, id);
  assert.equal(list[0].state, "scheduled");
  assert.equal(list[0].sendAt, sendAt);
  assert.deepEqual(await mine(rixit), [], "only the author sees it");
  assert.equal(await pmWith(rixit, rahul.id), undefined, "not sent yet");
  const m = await waitFor(async () => (await pmWith(rixit, rahul.id))?.messages.find((x) => x.text === "Good morning (scheduled)"), SOON + 15_000, "the scheduled message");
  assert.ok(m.createdAt >= sendAt, "not early");
  assert.ok(m.createdAt - sendAt < 5_000, `on time (${m.createdAt - sendAt} ms late)`);
  assert.equal(m.authorId, rahul.id);
  assert.equal((await pmWith(rixit, rahul.id)).unread, 1, "unread like any message");
  assert.deepEqual(await mine(rahul), [], "gone from the list once sent");
});

test("edit the words and the time, send now, cancel (REST routes too)", async () => {
  const later = Date.now() + 3_600_000;
  const id = ok(await rahul.act("scheduled.create", { kind: "pm", targetId: rixitId, text: "first words", sendAt: later }));
  ok(await rahul.act("scheduled.edit", { id, text: "better words", sendAt: later + 60_000 }));
  let [s] = await mine(rahul);
  assert.equal(s.text, "better words");
  assert.equal(s.sendAt, later + 60_000);
  assert.ok(s.editedAt);
  assert.equal((await rixit.act("scheduled.cancel", { id })).status, 404, "someone else's");
  assert.equal((await rixit.act("scheduled.edit", { id, text: "hijack" })).status, 404, "someone else's");

  // REST: PATCH, POST …/send, DELETE
  assert.equal((await rahul.rest("PATCH", `/scheduled/${id}`, { text: "rest words" })).status, 200);
  assert.equal((await mine(rahul))[0].text, "rest words");
  assert.equal((await rahul.rest("DELETE", `/scheduled/${id}`)).status, 200);
  assert.deepEqual(await mine(rahul), [], "cancelled");
  assert.equal((await rahul.act("scheduled.edit", { id, text: "again" })).status, 404, "a cancelled one can't change");

  const id2 = (await rahul.rest("POST", "/scheduled", { kind: "pm", targetId: rixitId, text: "sent right away", sendAt: later })).body.id;
  assert.ok(id2);
  assert.equal((await rahul.rest("POST", `/scheduled/${id2}/send`)).status, 200);
  await waitFor(async () => (await pmWith(rixit, rahul.id))?.messages.some((x) => x.text === "sent right away"), 8_000, "send now");
  await sleep(1500);
  assert.ok(!(await pmWith(rixit, rahul.id)).messages.some((x) => x.text === "rest words"), "the cancelled one never went out");
  assert.equal((await pmWith(rixit, rahul.id)).messages.filter((x) => x.text === "sent right away").length, 1, "exactly once");
});

test("groups, the inbox (internal note) and the customer's chat with our team", async () => {
  gid = ok(await rahul.act("group.create", { name: "Scheduled", memberIds: [rixitId] })).id;
  ok(await rahul.act("scheduled.create", { kind: "group", targetId: gid, text: "group hello later", sendAt: Date.now() + SOON }));
  ok(await nisha.act("scheduled.create", { kind: "conv", targetId: "cv1", audience: "internal", text: "note later", sendAt: Date.now() + SOON }));
  ok(await rahul.act("scheduled.create", { kind: "chat", text: "support later", sendAt: Date.now() + SOON }));
  assert.equal((await mine(nisha, "?kind=conv&target=cv1")).length, 1);
  await waitFor(async () => (await rixit.get("/people")).groups.find((g) => g.id === gid)?.messages.some((m) => m.text === "group hello later" && m.authorId === rahul.id), SOON + 15_000, "group message");
  await waitFor(async () => (await nisha.get("/state")).state.db.messages.some((m) => m.conversationId === "cv1" && m.audience === "internal" && m.text === "note later"), 10_000, "internal note");
  await waitFor(async () => (await nisha.get("/state")).state.db.messages.some((m) => m.text === "support later" && m.direction === "in"), 10_000, "customer's message in the inbox");
  assert.deepEqual(await mine(rahul), []);
  assert.deepEqual(await mine(nisha), []);
});

test("a send refused at its time (you blocked them) becomes failed with the reason; edit gives it another try", async () => {
  const id = ok(await rahul.act("scheduled.create", { kind: "pm", targetId: rixitId, text: "after the block", sendAt: Date.now() + SOON }));
  ok(await rahul.act("pm.block", { userId: rixitId }));
  const failed = await waitFor(async () => (await mine(rahul)).find((x) => x.id === id && x.state === "failed"), SOON + 15_000, "failed");
  assert.match(failed.error, /Unblock/);
  assert.ok(!(await pmWith(rixit, rahul.id)).messages.some((x) => x.text === "after the block"));
  assert.equal((await rahul.act("scheduled.edit", { id, sendAt: Date.now() + SOON })).status, 400, "still blocked");
  ok(await rahul.act("pm.unblock", { userId: rixitId }));
  ok(await rahul.act("scheduled.edit", { id, sendAt: Date.now() + SOON }));
  assert.equal((await mine(rahul))[0].state, "scheduled");
  ok(await rahul.act("scheduled.sendNow", { id }));
  await waitFor(async () => (await pmWith(rixit, rahul.id))?.messages.some((x) => x.text === "after the block"), 8_000, "sent after unblocking");
});
