import test from "node:test";
import assert from "node:assert/strict";
import { extensionHours, extensionLabel, extensionPrompt, paymentCountdown, paymentDeadline } from "../mobile/src/shared/p2pPaymentTime.ts";

test("payment countdown stays readable across day, hour and expiry boundaries", () => {
  assert.equal(paymentCountdown(48 * 3600000 + 15000), "2d 00:00:15");
  assert.equal(paymentCountdown(86400000 - 1000), "23:59:59");
  assert.equal(paymentCountdown(2 * 3600000 + 15 * 60000), "2:15:00");
  assert.equal(paymentCountdown(59999), "01:00");
  assert.equal(paymentCountdown(1), "00:01");
  assert.equal(paymentCountdown(-1000), "00:00");
});

test("both confirmation options preview the new deadline relative to the order", () => {
  const deadline = Date.UTC(2026, 11, 31, 23, 45, 30);
  assert.deepEqual(extensionHours.map(extensionLabel), ["2 hours", "2 days"]);
  for (const hours of [2, 48]) {
    const prompt = extensionPrompt(deadline, hours);
    assert.ok(prompt.title.includes(extensionLabel(hours)));
    assert.ok(prompt.message.includes(paymentDeadline(deadline + hours * 3600000)));
    assert.match(prompt.message, /once/);
  }
});
