// Opt in only on a disposable local API with demo data and email verification off.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

test("admins can restrict P2P or revoke a customer's whole account until restored", {
  skip: process.env.CUSTOMER_ACCESS_TEST !== "true",
}, async () => {
  const origin = new URL(process.env.API_URL);
  assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname));
  const send = (token, path, body) => fetch(origin.origin + "/api/v1" + path, {
    method: body ? "POST" : "GET", redirect: "error",
    headers: { ...(token && { authorization: "Bearer " + token }), ...(body && !(body instanceof FormData) && { "content-type": "application/json" }) },
    body: body instanceof FormData ? body : JSON.stringify(body),
  });
  async function ok(response) {
    const res = await response, data = await res.json();
    assert.ok(res.ok, res.status + " " + (data.error ?? ""));
    return data;
  }
  const login = (email, password = "demo123") => send(null, "/auth/login", { email, password });
  const action = (token, type, payload) => send(token, "/actions", { type, payload });
  const admin = await ok(login("nisha@company.in"));
  const agent = await ok(login("arjun@company.in"));
  const email = randomUUID() + "@example.test", password = "DemoPassword123";
  const customer = await ok(send(null, "/auth/signup", { name: "Access Test", email, password }));
  const id = customer.user.id, device = customer.accessToken;
  const other = (await ok(login(email, password))).accessToken;
  const change = (expected, access, actor = admin.accessToken, target = id) =>
    action(actor, "customer.access", { id: target, expected, access });
  const market = token => ok(send(token, "/p2p"));
  const record = async () => (await ok(send(admin.accessToken, "/state"))).state.db.customers.find(c => c.id === id);
  assert.equal((await change("active", "account", agent.accessToken)).status, 403);
  assert.equal((await change("active", "account", device)).status, 403);
  assert.equal((await change("active", "account", admin.accessToken, agent.user.id)).status, 404);
  assert.equal((await change("active", "bad")).status, 400);
  await ok(action(admin.accessToken, "customer.verify", { id, verified: true }));
  await ok(action(device, "p2p.payTo", { upi: "demo@sample", accountName: "Access Test" }));
  const file = new FormData();
  file.append("file", new Blob([Buffer.from("89504e470d0a1a0a30303030", "hex")], { type: "image/png" }), "test.png");
  const image = (await ok(send(device, "/files", file))).id;
  const adId = (await ok(action(device, "p2p.ad.create", {
    side: "sell", product: "Access test", price: 500, minAmount: 500, maxAmount: 1000,
    totalQty: 2, payments: ["UPI"], payWindowMin: 15, image,
  }))).result;
  const visible = async () => (await market(agent.accessToken)).ads.some(ad => ad.id === adId);
  assert.equal(await visible(), true);
  await ok(change("active", "p2p"));
  assert.equal((await record()).p2pSuspended, true);
  assert.equal((await change("active", "account")).status, 409, "stale admin form");
  assert.equal((await send(device, "/state")).status, 200);
  assert.equal((await send(other, "/state")).status, 200);
  const blocked = await send(device, "/p2p");
  assert.equal(blocked.status, 403);
  assert.equal((await blocked.json()).code, "p2p_suspended");
  assert.equal((await action(other, "p2p.ad.toggle", { id: adId })).status, 403);
  assert.equal(await visible(), false);
  for (const token of [agent.accessToken, device]) {
    assert.ok([403, 404].includes((await send(token, "/files/" + image)).status));
  }
  assert.ok(!(await action(agent.accessToken, "p2p.order", { adId, qty: 1, paymentMethod: "UPI" })).ok);
  await ok(change("p2p", "active"));
  assert.equal(await visible(), true);
  assert.equal((await market(other)).cancellations.today, 0);
  await ok(change("active", "account"));
  assert.equal((await record()).active, false);
  assert.equal(await visible(), false);
  for (const token of [device, other]) assert.equal((await send(token, "/state")).status, 401);
  assert.equal((await login(email, password)).status, 403);
  await ok(change("account", "p2p"));
  const fresh = (await ok(login(email, password))).accessToken;
  assert.equal((await send(fresh, "/p2p")).status, 403);
  await ok(change("p2p", "active"));
  assert.equal((await send(device, "/state")).status, 401, "old sessions stay revoked");
  assert.equal((await record()).verified, true);
  assert.equal(await visible(), true);
  await market(fresh);
  const audit = (await ok(send(admin.accessToken, "/state"))).state.db.activity;
  assert.equal(audit.filter(a => a.entityId === id && a.sensitive && a.text.includes("access changed")).length, 5);
});
