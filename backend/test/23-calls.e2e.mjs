// Calls P0: POST /calls/test-token → a LiveKit token for a test room (open-source LiveKit, livekit\start-livekit.bat).
// Checks the token's claims; when the LiveKit dev server answers on :7880 it also checks the server is reachable.
// Does not reset the database.
import { test } from "node:test";
import assert from "node:assert/strict";

const API = (process.env.API_URL ?? "http://localhost:4000") + "/api/v1";
const J = { "content-type": "application/json" };
const login = async (email, password = "demo123") =>
  (await (await fetch(`${API}/auth/login`, { method: "POST", headers: J, body: JSON.stringify({ email, password }) })).json()).accessToken;
const testToken = (token, body = {}) =>
  fetch(`${API}/calls/test-token`, { method: "POST", headers: { ...J, ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
const claims = (jwt) => JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString());

test("signed-in only, and the room name is checked", async () => {
  assert.equal((await testToken(null)).status, 401);
  const t = await login("arjun@company.in");
  assert.equal((await testToken(t, { room: "bad room!" })).status, 400);
});

test("each signed-in device gets its own identity in the same room", async () => {
  const a = await login("arjun@company.in");
  const b = await login("arjun@company.in"); // same person, second phone
  const ra = await (await testToken(a)).json();
  const rb = await (await testToken(b)).json();
  assert.equal(ra.room, "p0-test");
  assert.match(ra.url, /^wss?:\/\//);
  const ca = claims(ra.token), cb = claims(rb.token);
  assert.equal(ca.video.room, "p0-test");
  assert.equal(ca.video.roomJoin, true);
  assert.equal(ca.sub, ra.identity);
  assert.notEqual(ca.sub, cb.sub); // two devices never share an identity
  assert.ok(ca.exp - ca.nbf <= 600, "token lives at most 10 minutes");
});

test("the LiveKit dev server answers (skipped when it isn't running)", async (t) => {
  const r = await fetch(process.env.LIVEKIT_TEST_URL ?? "http://localhost:7880").catch(() => null);
  if (!r) return t.skip("LiveKit server not running (livekit\\start-livekit.bat)");
  assert.equal(await r.text(), "OK");
});
