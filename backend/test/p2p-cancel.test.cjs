const test = require("node:test");
const assert = require("node:assert/strict");
const { P2PService } = require("../dist/p2p/p2p.service");
const { P2POrderEntity, UserEntity } = require("../dist/database/entities");
const { requireMarketAccess } = require("../dist/p2p/cancellation-limits");

function fixture() {
  const notices = [], counts = new Map();
  const ad = { totalQty: 10, availableQty: 0 };
  const order = { id: "po", ref: "P2P-100", status: "pending_payment", expiresAt: Date.now() + 60000,
    buyerId: "buyer", sellerId: "seller", product: "Sample", qty: 1 };
  const em = {
    findOne: async entity => entity === P2POrderEntity ? order : entity === UserEntity ? { active: true } : ad,
    findOneBy: async (_, { userId }) => counts.get(userId) ?? null,
    insert: async () => {},
    save: async (_, row) => { if (row?.userId) counts.set(row.userId, row); },
  };
  const tx = id => ({ em, user: { id } });
  const push = { notify: (_, users, notice) => notices.push({ users, ...notice }) };
  const service = new P2PService({}, {}, push, {});
  return { service, order, ad, tx, notices, counts };
}

for (const actor of ["buyer", "seller"]) {
  for (const status of ["pending_payment", "paid"]) {
    test(`${actor} confirms once at ${status}, only that person is counted`, async () => {
      const { service, order, ad, tx, notices, counts } = fixture();
      const peer = actor === "buyer" ? "seller" : "buyer";
      order.status = status;
      if (status === "paid") order.paidAt = Date.now();
      const action = { id: order.id, confirmed: true, expectedStatus: status };
      await assert.rejects(service.cancel(tx("other"), action), e => e.getStatus() === 404);
      await assert.rejects(service.cancel(tx(actor), { ...action, confirmed: false }), e => e.getStatus() === 400);
      await assert.rejects(service.cancel(tx(actor), { ...action, expectedStatus: "stale" }), e => e.getStatus() === 409);
      assert.equal(ad.availableQty, 0);
      assert.equal(counts.size, 0);
      await service.cancel(tx(actor), action);
      assert.equal(order.status, "cancelled");
      assert.equal(order.cancelledBy, actor);
      for (const who of [actor, peer]) await assert.rejects(service.cancel(tx(who), action), e => e.getStatus() === 409);
      assert.equal(ad.availableQty, 1);
      assert.equal(counts.get(actor).count, 1);
      assert.equal(counts.has(peer), false);
      assert.equal(notices.length, 1);
      assert.deepEqual(notices[0].users, [peer]);
      if (status === "paid") assert.equal(notices[0].body, `The ${actor} cancelled the order for ${order.product}.`);
    });
  }
}

test("buyer and seller cancellations share a single daily limit", async () => {
  const { service, order, tx, counts, notices } = fixture();
  for (let i = 0; i < 6; i++) {
    const status = i < 3 ? "pending_payment" : "paid";
    Object.assign(order, { id: "order-" + i, status, buyerId: i % 2 ? "other" : "me", sellerId: i % 2 ? "me" : "other" });
    await service.cancel(tx("me"), { id: order.id, confirmed: true, expectedStatus: status });
    assert.equal(counts.get("me").count, i + 1);
    assert.equal(counts.has("other"), false);
  }
  await assert.rejects(requireMarketAccess(tx("me").em, "me"), e => e.getStatus() === 403);
  await requireMarketAccess(tx("other").em, "other");
  assert.equal(notices.filter(n => n.data.kind === "access-paused").length, 1);
});

test("expired, appealed and completed orders cannot incur a manual cancellation", async () => {
  const { service, tx, order, counts, ad } = fixture();
  order.expiresAt = Date.now() - 1;
  for (const status of ["completed", "appeal", "pending_payment"]) {
    order.status = status;
    await assert.rejects(service.cancel(tx("buyer"), { id: order.id, confirmed: true, expectedStatus: status }), e => e.getStatus() === 409);
  }
  tx("system").em.query = async () => [{ id: order.id }];
  await service.expireDue(tx("system"));
  assert.equal(order.cancelledBy, "expired");
  assert.equal(ad.availableQty, 1);
  assert.equal(counts.size, 0);
});
