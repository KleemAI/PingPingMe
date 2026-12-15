// Calls v1: ringing over Socket.IO, accept / decline / end, call logs in the chat, blocks, groups (docs/calls-plan.md).
// Needs the API and the LiveKit dev server (livekit\start-livekit.bat; the API creates the rooms). Does not reset the
// database: it uses the demo team (Nisha, Arjun, Sneha), the demo reseller Kiran (also the outsider),
// two test customers, and a group it creates itself.
// Each caller → callee pair rings unanswered at most once per run (the limit is 3 per 10 minutes). The ring-timeout case waits for the server's real CALL_RING_SECONDS (45 s by default; set the same
// CALL_RING_SECONDS here if the API uses another value, or CALLS_SKIP_SLOW=1 to skip it).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { io } from "socket.io-client";

const ROOT = process.env.API_URL ?? "http://localhost:4000";
const API = ROOT + "/api/v1";
const J = { "content-type": "application/json" };
const RING_S = Number(process.env.CALL_RING_SECONDS ?? 45);

const sockets = [];
const login = async (email, password = "demo123") => {
  const b = await (await fetch(`${API}/auth/login`, { method: "POST", headers: J, body: JSON.stringify({ email, password }) })).json();
  return person(b.accessToken);
};
const person = async (token) => {
  const call = async (method, path, body) => {
    const r = await fetch(API + path, { method, headers: { ...J, authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const me = (await call("GET", "/auth/me")).body;
  return { token, id: me.id, name: me.name, username: me.username, call, act: (type, payload) => call("POST", "/actions", { type, payload }) };
};
/** A socket that keeps every call:* event it gets. */
const listen = (p) => new Promise((resolve, reject) => {
  const s = io(ROOT, { auth: { token: p.token }, transports: ["websocket"] });
  sockets.push(s);
  const events = [];
  for (const e of ["call:incoming", "call:update", "call:ended"]) s.on(e, (payload) => events.push({ e, call: payload.call }));
  const waitFor = (e, callId, ms = 5000) => new Promise((res, rej) => {
    const t0 = Date.now();
    const tick = () => {
      const hit = events.find((x) => x.e === e && x.call.id === callId);
      if (hit) return res(hit.call);
      if (Date.now() - t0 > ms) return rej(new Error(`no ${e} for ${callId} within ${ms} ms`));
      setTimeout(tick, 50);
    };
    tick();
  });
  s.on("ready", () => resolve({ events, waitFor, any: (callId) => events.filter((x) => x.call.id === callId) }));
  s.on("auth_error", () => reject(new Error("socket auth")));
  setTimeout(() => reject(new Error("socket timeout")), 8000);
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const claims = (jwt) => JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString());
const ok = (r) => { assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
/** Calls this test started: ended at the end even when a case fails, so nobody stays "busy" for the next run. */
const started = [];
const startCall = async (p, target, media = "audio") => {
  const r = await p.call("POST", "/calls", { target, media });
  if (r.status === 200) started.push({ p, id: r.body.call.id });
  return r;
};

let nisha, arjun, sneha, kiran, sN, sA, sS;

after(async () => {
  for (const { p, id } of started) await p.call("POST", `/calls/${id}/end`).catch(() => {});
  for (const s of sockets) s.close();
});

test("setup: sign in, open sockets, the LiveKit dev server is up", async (t) => {
  const lk = await fetch(process.env.LIVEKIT_TEST_URL ?? "http://127.0.0.1:7880").catch(() => null);
  if (!lk) t.diagnostic("LiveKit dev server not answering — starting calls will answer 503");
  [nisha, arjun, sneha, kiran] = await Promise.all(["nisha@company.in", "arjun@company.in", "sneha@company.in", "kiran@techhub.in"].map((e) => login(e)));
  [sN, sA, sS] = await Promise.all([nisha, arjun, sneha].map(listen));
  // leftovers of an earlier run (a block from a failed case) would change the answers below
  await sneha.act("pm.unblock", { userId: nisha.id });
});

test("signed-in only; bad input is refused", async () => {
  assert.equal((await fetch(`${API}/calls/active`)).status, 401);
  assert.equal((await fetch(`${API}/calls`, { method: "POST", headers: J, body: "{}" })).status, 401);
  assert.equal((await arjun.call("POST", "/calls", { target: { type: "personal", userId: sneha.id }, media: "hologram" })).status, 400);
  assert.equal((await arjun.call("POST", "/calls", { target: { type: "nobody" }, media: "audio" })).status, 400);
  assert.equal((await arjun.call("POST", "/calls", { target: { type: "personal", userId: arjun.id }, media: "audio" })).status, 400, "not yourself");
});

test("resellers and team members cannot call each other directly", async () => {
  const r = await kiran.call("POST", "/calls", { target: { type: "personal", userId: arjun.id }, media: "audio" });
  assert.equal(r.status, 403);
  assert.equal(r.body.error, "This person is unavailable for calls");
  const r2 = await arjun.call("POST", "/calls", { target: { type: "personal", userId: kiran.id }, media: "audio" });
  assert.equal(r2.status, 403);
  assert.equal(r2.body.error, "This person is unavailable for calls");
});

test("customers can call each other before sending a message", async (t) => {
  const customers = [];
  const stamp = Date.now();
  for (const label of ["caller", "callee"]) {
    const email = `${label}.${stamp}@example.in`;
    const r = await fetch(`${API}/auth/signup`, { method: "POST", headers: J, body: JSON.stringify({ name: "Call Tester", email, password: "secret123" }) });
    if (r.status !== 201) return t.skip(`couldn't sign up test customer (HTTP ${r.status})`);
    const b = await r.json();
    if (!b.accessToken) return t.skip("sign-up needs an email code here");
    customers.push(await person(b.accessToken));
  }
  const [caller, callee] = customers;
  assert.deepEqual(ok(await caller.call("GET", "/people")).chats, [], "no chat before the call");
  const recipient = await listen(callee);
  const { call } = ok(await startCall(caller, { type: "personal", userId: callee.id }));
  assert.equal(call.state, "ringing");
  assert.equal(call.personalChatId, undefined);
  await recipient.waitFor("call:incoming", call.id);
  ok(await caller.call("POST", `/calls/${call.id}/end`));
  for (const customer of customers) {
    const chats = ok(await customer.call("GET", "/people")).chats;
    assert.ok(chats.some((chat) => chat.messages.some((m) => m.call?.callId === call.id)), "the first call creates a history entry");
  }
});


test("customer finds Admin and Reseller by username, calls before chatting, and exchanges messages", async () => {
  const signup = await fetch(API + "/auth/signup", {
    method: "POST", headers: J,
    body: JSON.stringify({ name: "Customer Reseller Test", email: "direct." + Date.now() + "@example.in", password: "secret123" }),
  });
  assert.equal(signup.status, 201);
  const customer = await person((await signup.json()).accessToken);
  for (const peer of [nisha, kiran]) {
    const query = encodeURIComponent("@" + peer.username);
    const people = ok(await customer.call("GET", "/people/search?q=" + query)).people;
    assert.ok(people.some((person) => person.id === peer.id));
    const hits = ok(await customer.call("GET", "/search?type=personal&q=" + query)).hits;
    assert.ok(hits.some((hit) => hit.target.userId === peer.id));
  }
  const byEmail = ok(await customer.call("GET", "/people/search?q=kiran%40techhub.in")).people;
  assert.equal(byEmail.length, 0);
  assert.deepEqual(ok(await customer.call("GET", "/people")).chats, []);
  const adminCall = ok(await startCall(customer, { type: "personal", userId: nisha.id }));
  assert.equal(adminCall.call.personalChatId, undefined);
  await sN.waitFor("call:incoming", adminCall.call.id);
  ok(await customer.call("POST", "/calls/" + adminCall.call.id + "/end"));
  ok(await customer.act("pm.send", { userId: nisha.id, text: "Customer to Admin test" }));
  assert.ok(ok(await nisha.call("GET", "/people")).chats.find((x) => x.with.id === customer.id)?.messages.some((m) => m.text === "Customer to Admin test"));
  const incoming = await listen(kiran);
  const { call } = ok(await startCall(customer, { type: "personal", userId: kiran.id }, "video"));
  assert.equal(call.personalChatId, undefined);
  await incoming.waitFor("call:incoming", call.id);
  assert.ok(ok(await kiran.call("GET", "/calls/active")).incoming.some((x) => x.id === call.id));
  assert.equal(ok(await kiran.call("POST", "/calls/" + call.id + "/accept")).call.state, "active");
  ok(await customer.call("POST", "/calls/" + call.id + "/end"));
  const message = "Direct chat test " + Date.now();
  ok(await customer.act("pm.send", { userId: kiran.id, text: message }));
  const chat = ok(await kiran.call("GET", "/people")).chats.find((x) => x.with.id === customer.id);
  assert.ok(chat?.messages.some((m) => m.text === message));
  ok(await kiran.act("pm.send", { chatId: chat.id, text: "Reply to " + message }));
  assert.ok(ok(await customer.call("GET", "/people")).chats.find((x) => x.id === chat.id)?.messages.some((m) => m.text === "Reply to " + message));
});

let callId;
test("personal call: rings over Socket.IO, accept makes it active, end gives a completed log in both chats", async () => {
  const r = ok(await startCall(arjun, { type: "personal", userId: sneha.id }, "video"));
  callId = r.call.id;
  assert.equal(r.call.state, "ringing");
  assert.equal(r.call.kind, "personal");
  assert.equal(r.call.peer.id, sneha.id);
  assert.equal(r.join.room, callId);
  assert.match(r.join.url, /^wss?:\/\//);
  const c = claims(r.join.token);
  assert.equal(c.video.room, callId);
  assert.equal(c.sub, r.join.identity);
  assert.ok(c.sub.startsWith(`${arjun.id}:`), "identity is userId:session");
  assert.ok(c.exp - c.nbf <= 120, "token lives at most 2 minutes");

  const incoming = await sS.waitFor("call:incoming", callId);
  assert.equal(incoming.peer.id, arjun.id, "the callee sees the caller as the peer");
  assert.equal(incoming.media, "video");
  const active = ok(await sneha.call("GET", "/calls/active"));
  assert.ok(active.incoming.some((x) => x.id === callId), "GET /calls/active lists it as incoming");

  const acc = ok(await sneha.call("POST", `/calls/${callId}/accept`));
  assert.equal(acc.call.state, "active");
  assert.ok(claims(acc.join.token).sub.startsWith(`${sneha.id}:`));
  const upd = await sA.waitFor("call:update", callId);
  assert.equal(upd.state, "active");

  await sleep(1100);
  const end = ok(await arjun.call("POST", `/calls/${callId}/end`));
  assert.equal(end.call.state, "ended");
  assert.equal(end.call.endReason, "completed");
  assert.ok(end.call.durationMs >= 1000);
  assert.equal((await sS.waitFor("call:ended", callId)).endReason, "completed");

  for (const p of [arjun, sneha]) {
    const chats = ok(await p.call("GET", "/people")).chats;
    const log = chats.flatMap((ch) => ch.messages).find((m) => m.call?.callId === callId);
    assert.ok(log, `${p.name} sees the call log`);
    assert.equal(log.call.outcome, "completed");
    assert.equal(log.call.media, "video");
    assert.equal(log.authorId, arjun.id);
    assert.match(log.text, /^Video call · \d+:\d\d$/);
  }
  assert.equal((await sneha.call("POST", `/calls/${callId}/accept`)).status, 409, "an ended call can't be answered");
});

test("GET /calls/:id is for the people in the call only", async () => {
  assert.equal(ok(await sneha.call("GET", `/calls/${callId}`)).id, callId);
  const r = await kiran.call("GET", `/calls/${callId}`);
  assert.equal(r.status, 404);
  assert.equal(r.body.error, "Call not found");
  assert.equal((await kiran.call("POST", `/calls/${callId}/join`)).status, 404);
});

test("decline ends a personal call for both", async () => {
  const r = ok(await startCall(sneha, { type: "personal", userId: arjun.id }));
  const id = r.call.id;
  await sA.waitFor("call:incoming", id);
  const d = ok(await arjun.call("POST", `/calls/${id}/decline`));
  assert.equal(d.call.state, "ended");
  assert.equal(d.call.endReason, "declined");
  assert.equal((await sS.waitFor("call:ended", id)).endReason, "declined");
  const log = ok(await arjun.call("GET", "/people")).chats.flatMap((c) => c.messages).find((m) => m.call?.callId === id);
  assert.equal(log?.text, "Missed voice call");
});

test("busy: someone already on a call isn't rung", async () => {
  const first = ok(await startCall(nisha, { type: "personal", userId: sneha.id }));
  await sS.waitFor("call:incoming", first.call.id);
  ok(await sneha.call("POST", `/calls/${first.call.id}/accept`));
  const second = ok(await startCall(arjun, { type: "personal", userId: sneha.id }));
  assert.equal(second.call.state, "ended");
  assert.equal(second.call.endReason, "busy");
  assert.equal(second.join, undefined, "no room for a call that ended at once");
  assert.equal(sS.any(second.call.id).filter((x) => x.e === "call:incoming").length, 0);
  ok(await sneha.call("POST", `/calls/${first.call.id}/leave`));
  assert.equal(ok(await nisha.call("GET", `/calls/${first.call.id}`)).endReason, "completed");
});

test("blocks: the blocker can't call; a blocked caller's call rings silently and the callee never hears of it", async () => {
  ok(await sneha.act("pm.block", { userId: nisha.id }));
  try {
    const mine = await sneha.call("POST", "/calls", { target: { type: "personal", userId: nisha.id }, media: "audio" });
    assert.equal(mine.status, 400);
    assert.equal(mine.body.error, "Unblock to call");

    const r = ok(await startCall(nisha, { type: "personal", userId: sneha.id }));
    const id = r.call.id;
    assert.equal(r.call.state, "ringing", "looks like any ringing call to the caller");
    assert.ok(r.join?.token);
    await sleep(1500);
    assert.equal(sS.any(id).length, 0, "no socket event for the callee");
    assert.equal((await sneha.call("GET", `/calls/${id}`)).status, 404);
    assert.ok(!ok(await sneha.call("GET", "/calls/active")).incoming.some((x) => x.id === id));
    assert.equal((await sneha.call("POST", `/calls/${id}/accept`)).status, 404);
    assert.equal((await sneha.call("POST", `/calls/${id}/decline`)).status, 404);
    const end = ok(await nisha.call("POST", `/calls/${id}/end`));
    assert.equal(end.call.endReason, "cancelled");
    assert.ok(!["busy", "declined"].includes(end.call.endReason));
    await sleep(300);
    assert.equal(sS.any(id).length, 0, "not even when it ends");
    const snehaSees = ok(await sneha.call("GET", "/people")).chats.flatMap((c) => c.messages).some((m) => m.call?.callId === id);
    assert.equal(snehaSees, false, "no call log for the callee");
    const nishaSees = ok(await nisha.call("GET", "/people")).chats.flatMap((c) => c.messages).some((m) => m.call?.callId === id);
    assert.equal(nishaSees, true, "the caller keeps the log");
  } finally {
    await sneha.act("pm.unblock", { userId: nisha.id });
  }
});

let groupId;
test("group call: members ring, accept and join, outsiders get 404, leave, end for all, log in the group", async () => {
  const g = await nisha.act("group.create", { name: `Call test ${Date.now() % 100000}`, memberIds: [arjun.id, sneha.id] });
  assert.equal(g.status, 200, JSON.stringify(g.body));
  groupId = typeof g.body.result === "string" ? g.body.result : g.body.result.id;
  assert.equal((await kiran.call("POST", "/calls", { target: { type: "group", groupId }, media: "video" })).status, 403, "resellers never");

  const r = ok(await startCall(nisha, { type: "group", groupId }, "video"));
  const id = r.call.id;
  assert.equal(r.call.kind, "group");
  assert.equal(r.call.groupId, groupId);
  const inc = await sA.waitFor("call:incoming", id);
  assert.equal(inc.groupId, groupId);
  await sS.waitFor("call:incoming", id);
  assert.ok(ok(await sneha.call("GET", "/calls/active")).groups.some((x) => x.id === id), "listed for the Join banner");

  const again = ok(await sneha.call("POST", "/calls", { target: { type: "group", groupId }, media: "video" }));
  assert.equal(again.call.id, id, "calling a group with a call going on joins that call");
  ok(await arjun.call("POST", `/calls/${id}/accept`));
  const joined = ok(await sneha.call("POST", `/calls/${id}/join`));
  assert.equal(joined.call.state, "active");
  assert.equal(joined.call.participants.filter((p) => p.state === "accepted").length, 3);

  assert.equal((await kiran.call("GET", `/calls/${id}`)).status, 404);
  assert.equal((await kiran.call("POST", `/calls/${id}/join`)).status, 404);
  assert.equal((await arjun.call("POST", `/calls/${id}/end`)).status, 403, "only the starter or a group admin ends it for all");

  const left = ok(await arjun.call("POST", `/calls/${id}/leave`));
  assert.equal(left.call.state, "active", "the others are still in it");
  assert.equal(left.call.participants.find((p) => p.userId === arjun.id).state, "left");
  await sleep(1000);
  const end = ok(await nisha.call("POST", `/calls/${id}/end`));
  assert.equal(end.call.endReason, "completed");
  await sS.waitFor("call:ended", id);
  const group = ok(await sneha.call("GET", "/people")).groups.find((x) => x.id === groupId);
  const log = group.messages.find((m) => m.call?.callId === id);
  assert.ok(log, "call log in the group");
  assert.equal(log.system, true);
  assert.equal(log.call.participants, 3);
  assert.match(log.text, /^Video call · 3 people · \d+:\d\d$/);
});

test("ring timeout: nobody answers → missed on both sides", { skip: process.env.CALLS_SKIP_SLOW ? "CALLS_SKIP_SLOW set" : false, timeout: (RING_S + 40) * 1000 }, async () => {
  const r = ok(await startCall(arjun, { type: "personal", userId: nisha.id }));
  const id = r.call.id;
  await sN.waitFor("call:incoming", id);
  const ended = await sA.waitFor("call:ended", id, (RING_S + 30) * 1000);
  assert.equal(ended.endReason, "missed");
  assert.equal(ended.participants.find((p) => p.userId === nisha.id).state, "missed");
  assert.equal((await sN.waitFor("call:ended", id)).endReason, "missed");
  const log = ok(await nisha.call("GET", "/people")).chats.flatMap((c) => c.messages).find((m) => m.call?.callId === id);
  assert.equal(log?.call.outcome, "missed");
});
