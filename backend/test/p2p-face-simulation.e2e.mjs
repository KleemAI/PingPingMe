import assert from "node:assert/strict";
import { test } from "node:test";

// This suite creates fictional sellers on an explicitly selected test API.
const enabled = process.env.P2P_SIMULATE_FACE === "true";
const root = new URL(process.env.API_URL ?? "http://127.0.0.1:4000");
const local = ["127.0.0.1", "localhost", "[::1]"].includes(root.hostname);
const api = root.origin + "/api/v1";
const auth = token => ({ authorization: "Bearer " + token });
const post = (path, data, token) => fetch(api + path, {
  method: "POST", headers: { "content-type": "application/json", ...(token && auth(token)) },
  body: JSON.stringify(data),
});
const action = (token, type, payload) => post("/actions", { type, payload }, token);
const simulate = (token, scenario, extra) => action(token, "p2p.face.simulate", { scenario, ...extra });
const state = async token => {
  const response = await fetch(api + "/p2p", { headers: auth(token) });
  assert.equal(response.status, 200);
  return response.json();
};
async function login(email, password = "demo123") {
  const res = await post("/auth/login", { email, password });
  assert.equal(res.status, 200);
  return (await res.json()).accessToken;
}

test("P2P face simulation stays private and cannot approve sellers", { skip: !local || !enabled }, async () => {
  const email = `sample.face.${Date.now()}@example.invalid`;
  const signup = await post("/auth/signup", { name: "Sample Seller", email, password: "demo1234" });
  assert.equal(signup.status, 201);
  const customer = (await signup.json()).accessToken;
  assert.ok(customer, "Use a local demo API with email verification disabled");
  const buyer = await login("nisha@company.in");
  const reseller = await login("farhan@metroelec.in");
  const approved = await login("kiran@techhub.in");
  assert.equal((await state(customer)).faceSimulation, undefined);
  assert.equal((await simulate(customer, "live")).status, 409, "requires an active pending ad");
  for (const user of [buyer, approved]) {
    assert.equal((await state(user)).faceSimulation, undefined);
    assert.equal((await simulate(user, "live")).status, 403);
  }
  for (const token of [customer, reseller]) {
    const other = token === customer ? reseller : customer;
    const before = (await state(other)).faceSimulation;
    const created = await action(token, "p2p.ad.create", {
      side: "sell", product: "Sample face check ad", price: 100, totalQty: 2,
      minAmount: 100, maxAmount: 200, payments: ["UPI"], payWindowMin: 15,
    });
    assert.equal(created.status, 200);
    const { result: id } = await created.json();
    assert.equal((await simulate(token, "reset")).status, 200);
    assert.equal((await state(token)).faceSimulation, "ready");
    assert.equal((await simulate(token, "live", { userId: "another-seller" })).status, 400);
    assert.equal((await simulate(token, "unknown")).status, 400);
    assert.equal((await simulate(token, "photo")).status, 200);
    assert.equal((await state(token)).faceSimulation, "failed");
    assert.equal((await simulate(token, "live")).status, 200);
    const secondSession = token === customer ? await login(email, "demo1234") : await login("farhan@metroelec.in");
    const result = await state(secondSession);
    assert.equal(result.faceSimulation, "passed");
    assert.equal(result.merchants.find(m => m.id === result.meId).verified, false);
    assert.equal(result.ads.find(a => a.id === id).pendingReason, "verification");
    assert.equal((await simulate(token, "photo")).status, 409, "stale retry cannot replace a pass");
    assert.equal((await state(other)).faceSimulation, before);
    assert.ok(!(await state(buyer)).ads.some(a => a.id === id));
    assert.equal((await action(token, "p2p.ad.toggle", { id })).status, 403);
    assert.equal((await action(buyer, "p2p.order", { adId: id, qty: 1, paymentMethod: "UPI" })).status, 409);
    assert.equal((await simulate(token, "reset")).status, 200);
    assert.equal((await state(secondSession)).faceSimulation, "ready");
  }
});
