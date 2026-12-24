const test = require("node:test");
const assert = require("node:assert/strict");
const { cancellationState, recordCancellation, requireMarketAccess } = require("../dist/p2p/cancellation-limits");

test("an admin suspension has no timer and does not replace a six-order pause", async () => {
  const user = { active: true, p2pSuspended: true };
  const row = { count: 6, strikes: 2, blockedUntil: Date.now() + 3600000 };
  const em = { findOne: async () => user, findOneBy: async () => row };
  await assert.rejects(requireMarketAccess(em, "seller"), e =>
    e.getStatus() === 403 && e.extra.code === "p2p_suspended" && !e.extra.blockedUntil);
  user.p2pSuspended = false;
  await assert.rejects(requireMarketAccess(em, "seller"), e =>
    e.extra.code === "p2p_paused" && e.extra.blockedUntil === row.blockedUntil);
  user.active = false;
  await assert.rejects(requireMarketAccess(em, "seller"), e => e.getStatus() === 401);
});

test("six cancellations per Indian calendar day trigger 24h, 48h and then 7-day P2P pauses", async t => {
  let row = null;
  const em = {
    findOne: async () => ({ active: true }),
    findOneBy: async () => row,
    save: async (_, value) => { row = { ...value }; },
  };
  let now = Date.parse("2026-03-01T18:29:59.000Z");
  t.mock.method(Date, "now", () => now);
  const tx = { em, user: { id: "buyer" } };
  for (let i = 0; i < 5; i++) await recordCancellation(tx, now);
  assert.equal(cancellationState(row).today, 5);
  await requireMarketAccess(em, "buyer");
  now += 1000;
  assert.equal(cancellationState(row).today, 0);
  for (const hours of [24, 48, 168, 168]) {
    assert.equal(cancellationState(row).nextBlockHours, hours);
    for (let i = 1; i <= 6; i++) {
      await requireMarketAccess(em, "buyer");
      await recordCancellation(tx, now);
      assert.equal(cancellationState(row).today, i);
    }
    const until = now + hours * 3600000;
    assert.equal(row.blockedUntil, until);
    now = until - 1;
    await assert.rejects(requireMarketAccess(em, "buyer"), e => e.getStatus() === 403 && e.extra.blockedUntil === until);
    now = until;
    await requireMarketAccess(em, "buyer");
    assert.equal(cancellationState(row).today, 0);
  }
});
