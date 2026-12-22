import assert from "node:assert/strict";
import { test } from "node:test";
import { recentApproval, reviewPreview, sellerProgress, verificationSteps } from "../mobile/src/shared/sellerReview.ts";

test("Private previews reject unavailable, unexpected, empty and oversized files before rendering", async () => {
  const headers = { "content-type": "application/pdf" };
  await assert.rejects(reviewPreview(new Response("Unavailable", { status: 404, headers }), "pdf"), /unavailable/);
  await assert.rejects(reviewPreview(new Response("text", { headers }), "png"), /unavailable/);
  await assert.rejects(reviewPreview(new Response("", { headers }), "pdf"), /size/);
  await assert.rejects(reviewPreview(new Response(new Uint8Array(5 * 1024 * 1024 + 1), { headers }), "pdf"), /size/);
});

test("A seller can open Verification before creating an ad or when checks are unavailable", () => {
  assert.equal(sellerProgress({}, false, false, true).view, "start");
  assert.equal(sellerProgress({}, false, true, true).view, "unavailable");
  assert.equal(sellerProgress({ faceCamera: "ready" }, false, true, false).view, "unavailable");
});

test("Only the live check opens the upload form, including for corrections", () => {
  for (const faceCamera of ["ready", "no_face", "multiple", "motion"]) {
    assert.deepEqual(sellerProgress({ faceCamera }, false, true, true), { view: "face", step: 0 });
  }
  assert.equal(sellerProgress({ faceSimulation: "passed" }, false, true, true).view, "face");
  const passed = { faceCamera: "passed" };
  assert.deepEqual(sellerProgress(passed, false, true, true), { view: "review", step: 1 });
  const corrected = { ...passed, sellerReview: { status: "changes" } };
  assert.equal(sellerProgress(corrected, false, true, true).step, 1);
  assert.equal(sellerProgress({ ...corrected, faceCamera: "ready" }, false, true, true).view, "face");
});

test("Review and email progress survive missing camera state, and completion requires seller access", () => {
  const status = (status, canSell) => sellerProgress({ sellerReview: { status } }, canSell, true, true);
  assert.deepEqual(status("pending", false), { view: "review", step: 2 });
  assert.deepEqual(status("email_pending", false), { view: "review", step: 3 });
  assert.equal(status("approved", false).view, "unavailable");
  assert.deepEqual(status("approved", true), { view: "review", step: verificationSteps.length });
  assert.equal(sellerProgress({}, true, false, false).view, "verified");
});

test("Recent approval notices belong to a verified seller and expire after a day", () => {
  const now = Date.now();
  const me = { id: "seller1", role: "customer", verified: true, sellerApprovedAt: now };
  assert.deepEqual(recentApproval(me), { key: "seller_approval_seller1", at: now });
  assert.equal(recentApproval({ ...me, role: "reseller" }).at, now);
  assert.equal(recentApproval({ ...me, role: "admin" }), undefined);
  assert.equal(recentApproval({ ...me, verified: false }), undefined);
  assert.equal(recentApproval(me, now + 86400001), undefined);
});
