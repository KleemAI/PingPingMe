// Run after compiling the API. All mail requests are intercepted in this process.
import assert from "node:assert/strict";
import { test } from "node:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { faceCameraEnabled, faceSimulationEnabled } from "../dist/p2p/face-simulation.js";
import { sealEvidence, openEvidence, checkReviewKey } from "../dist/p2p/review-files.js";
import { Mailer } from "../dist/mail/mailer.service.js";

test("deployed review requires an explicit safe configuration and a persistent key", t => {
  const dir = mkdtempSync(join(tmpdir(), "ppm-review-"));
  const key = join(dir, "review.key");
  t.after(() => rmSync(dir, { recursive: true }));
  Object.assign(process.env, {
    NODE_ENV: "production", COOKIE_SECURE: "true", DATABASE_URL: "postgres://example.invalid/app",
    DB_SSL: "true", DB_SYNC: "false", ALLOW_RESET: "false", SEED_DEMO: "false", P2P_FACE_CAMERA: "true",
    P2P_SELLER_REVIEW: "false", P2P_SIMULATE_FACE: "false", P2P_REVIEW_KEY_FILE: key,
  });
  assert.equal(faceCameraEnabled(), false);
  process.env.P2P_SELLER_REVIEW = "true";
  assert.equal(faceCameraEnabled(), true);
  for (const [name, value] of Object.entries({ COOKIE_SECURE: "false", DB_SYNC: "true", ALLOW_RESET: "true",
    DB_SSL: "false", SEED_DEMO: "true", P2P_SIMULATE_FACE: "true", P2P_REVIEW_KEY_FILE: "" })) {
    const before = process.env[name];
    process.env[name] = value;
    assert.equal(faceCameraEnabled(), false, name);
    assert.equal(faceSimulationEnabled(), false);
    process.env[name] = before;
  }
  assert.throws(checkReviewKey);
  writeFileSync(key, randomBytes(12), { mode: 0o600 });
  assert.throws(checkReviewKey);
  writeFileSync(key, randomBytes(32));
  chmodSync(key, 0o644);
  assert.throws(checkReviewKey, /service group/);
  chmodSync(key, 0o640);
  checkReviewKey();
  const file = label => ({ buffer: Buffer.from("%PDF-1.4\n" + label + "\n%%EOF") });
  const files = { identity: [file("sample ID")], statement: [file("sample statement")] };
  const [item] = sealEvidence("sample", files);
  assert.deepEqual(openEvidence("sample", 0, item.ext, item.data), files.identity[0].buffer);
  assert.throws(() => openEvidence("another", 0, item.ext, item.data));
});

test("production cannot enable selling directly while review is disabled", async () => {
  const { UsersService } = await import("../dist/users/users.service.js");
  const service = new UsersService({});
  const tx = { user: { role: "admin" }, em: { findOne: async () => ({ id: "sample", verified: false }) } };
  process.env.NODE_ENV = "production";
  process.env.P2P_SELLER_REVIEW = "false";
  await assert.rejects(service.verifyCustomer(tx, { id: "sample", verified: true }), err => err.getStatus() === 409 && /Review the seller/.test(err.getResponse().error));
});

test("only designated file links can authenticate from the query", async () => {
  const { tokenFrom } = await import("../dist/auth/session-cookie.js");
  const request = { headers: {}, query: { access_token: "sample" } };
  assert.equal(tokenFrom(request), undefined);
  assert.equal(tokenFrom(request, true), "sample");
  assert.equal(tokenFrom({ ...request, headers: { cookie: "bm_session=web" } }), "web");
});

test("Resend accepts only acknowledged requests and retries with the same review key", async t => {
  process.env.P2P_RESEND_API_KEY = "test-only";
  process.env.P2P_RESEND_FROM = "Test <review@example.invalid>";
  const mail = new Mailer();
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push({ url, ...options });
    return requests.length === 1 ? new Response(null, {status: 503}) : Response.json({ id: "mail-id" });
  });
  const args = ["qa@example.invalid", "customer", "review-id"];
  assert.equal(await mail.sendSellerApproval(...args), false);
  assert.equal(await mail.sendSellerApproval(...args), true);
  assert.equal(await mail.sendSellerApproval("rahul@example.in", "customer", "demo"), false);
  assert.equal(requests.length, 2);
  for (const r of requests) {
    assert.equal(r.url, "https://api.resend.com/emails");
    assert.equal(r.headers["Idempotency-Key"], "seller-approval/review-id");
    assert.deepEqual(JSON.parse(r.body).to, [args[0]]);
    assert.equal(JSON.parse(r.body).attachments, undefined);
  }
});
