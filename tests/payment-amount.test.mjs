import test from "node:test";
import assert from "node:assert/strict";
import { inr, subtotal, minimumUnits, maximumUnits } from "../mobile/src/shared/p2pMoney.ts";

test("buyer and seller see the exact amount in rupees and paise", () => {
  assert.equal(inr(99.49), "₹99.49");
  assert.equal(inr(99.5), "₹99.50");
  assert.equal(inr(0.01), "₹0.01");
  assert.equal(inr(100000), "₹1,00,000");
  assert.equal(inr(subtotal(99.49, 3)), "₹298.47");
});

test("quantity limits and totals use whole paise", () => {
  assert.equal(subtotal(0.1, 3), 0.3);
  assert.equal(maximumUnits(0.3, 0.1), 3);
  assert.equal(minimumUnits(0.07, 0.01), 7);
  assert.equal(maximumUnits(99.49, 99.49), 1);
  assert.equal(maximumUnits(298.46, 99.49), 2);
});
