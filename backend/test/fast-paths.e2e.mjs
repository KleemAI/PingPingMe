// Run on a freshly seeded, disposable loopback API with RATE_LIMIT_SCALE=100.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

test("concurrent sessions, chat isolation, and a race for the last unit", { skip: process.env.PPM_RACE_TEST !== "true" }, async t => {
  const url = new URL(process.env.API_URL);
  assert.equal(url.hostname, "127.0.0.1");
  const request = async (path, token, body, expected = 200) => {
    const r = await fetch(url.origin + "/api/v1/" + path, {
      redirect: "error", method: body ? "POST" : "GET",
      headers: { "Content-Type": "application/json", ...(token && { Authorization: "Bearer " + token }) },
      body: JSON.stringify(body),
    });
    const data = await r.json();
    if (expected === null) return { status: r.status, data };
    assert.equal(r.status, expected, path + ": " + (data.error ?? ""));
    return data;
  };
  const act = async (token, type, payload, expected) => (await request("actions", token, { type, payload }, expected)).result;
  const creds = { email: randomUUID() + "@example.invalid", password: randomUUID() };
  const first = await request("auth/signup", null, { name: "First Buyer", ...creds }, 201);
  const b = await request("auth/signup", null, { name: "Second Buyer", email: randomUUID() + "@example.invalid", password: randomUUID() }, 201);
  const login = () => request("auth/login", null, creds);
  const a = await login();
  await t.test("the 51st concurrent sign-in revokes the oldest device", async () => {
    for (let i = 0; i < 47; i++) await login();
    const pair = await Promise.all([login(), login()]);
    for (const { token } of pair) assert.equal((await request("auth/devices", token)).length, 50);
    await request("auth/me", first.token, undefined, 401);
  });
  const version = async () => (await request("health")).version;
  await t.test("simultaneous first messages share one chat and both block directions are respected", async () => {
    const start = await version();
    const ids = await Promise.all([
      act(a.token, "pm.send", { userId: b.user.id, text: "first" }),
      act(b.token, "pm.send", { userId: a.user.id, text: "second" }),
    ]);
    assert.equal(ids[0], ids[1]);
    assert.equal(await version(), start + 2);
    const chatId = ids[0];
    await act(b.token, "pm.block", { userId: a.user.id });
    const blocked = await version();
    await act(b.token, "pm.send", { chatId, text: "refused" }, 400);
    assert.equal(await version(), blocked);
    await act(a.token, "pm.send", { chatId, text: "hidden" });
    await act(b.token, "pm.unblock", { userId: a.user.id });
    const messages = async token => (await request("people", token)).chats.find(c => c.id === chatId).messages.map(m => m.text);
    assert.ok((await messages(a.token)).includes("hidden"));
    assert.deepEqual((await messages(b.token)).sort(), ["first", "second"]);
  });
  await t.test("two buyers, one unit, one committed order and one version change", async () => {
    const seller = await request("auth/login", null, { email: "kiran@techhub.in", password: "demo123" });
    await act(seller.token, "p2p.payTo", { upi: "qa@sample", accountName: "TechHub Traders" });
    const adId = await act(seller.token, "p2p.ad.create", {
      product: "Last unit", side: "sell", price: 99, minAmount: 99, maxAmount: 99,
      totalQty: 1, payments: ["UPI"], payWindowMin: 15,
    });
    const start = await version();
    const results = await Promise.all([a,b].map(({token}) => request("actions", token,
      { type: "p2p.order", payload: { adId, paymentMethod: "UPI", qty: 1 } }, null)));
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
    assert.equal(await version(), start + 1);
    const market = await request("p2p", seller.token);
    assert.equal(market.orders.filter(o => o.adId === adId).length, 1);
    assert.equal(market.ads.find(a => a.id === adId).availableQty, 0);
  });
});
