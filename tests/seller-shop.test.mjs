import test from "node:test";
import assert from "node:assert/strict";
import { savedShops, shopView, filterCatalog, canMessageSeller, shopChatMode } from "../mobile/src/shared/sellerShop.ts";
import { cartLine, offer, firstPlanId } from "../mobile/src/shared/p2pMoney.ts";

const item = {
  id: "a", merchantId: "s", side: "sell", online: true, product: "Studio", category: "Templates",
  price: 1, minAmount: 99, maxAmount: 300, availableQty: 3,
  plans: [{ id: "1", label: "Lite", price: 1, soldOut: true }, { id: "2", label: "Premium", price: 99.49 }],
};
const order = { buyerId: "me", sellerId: "s", status: "paid" };
const line = { sellerId: "s", adId: "a", planId: "2", qty: 3 };
const s = { meId: "me", merchants: [{id: "s", name: "Paper Studio"}],
  ads: [item, { ...item, merchantId: "other" }, { ...item, side: "buy" }, { ...item, online: false }, { ...item, pendingReason: "verification" }],
  orders: [order, { ...order, sellerId: "other" }, { ...order, buyerId: "other" }, { ...order, status: "completed" }, { ...order, status: "cancelled" }],
  cart: [line, { ...line, sellerId: "other" }] };

test("shop tabs isolate a seller's public inventory, buyer's cart and orders", () => {
  const view = shopView(s, "s", "history");
  assert.equal(view.tab, "history");
  assert.deepEqual(view.products, [item]);
  assert.equal(view.buying.length, 1);
  assert.deepEqual(view.cart, [line]);
  assert.deepEqual(savedShops(s), [{id: "s", count: 1, name: "Paper Studio"}, {id: "other", count: 1, name: "Unavailable shop"}]);
  assert.deepEqual(view.history.map(x => x.status), ["completed", "cancelled"]);
  assert.deepEqual(filterCatalog(view.products, "Templates", " PREMIUM "), [item]);
  assert.deepEqual(filterCatalog(view.products, "Books", "Studio"), []);
  assert.equal(shopView(s, "me", "cart").tab, "catalog");
  assert.equal(canMessageSeller({ id: "a", kind: "team" }, { id: "b", kind: "reseller" }), false);
});

test("shop and chat offer four sections and old shop links fall back to the catalog", () => {
  assert.deepEqual(shopView(s, "s").tabs.map(t => t.id), ["catalog", "cart", "support", "history"]);
  assert.deepEqual(shopView(s, "me").tabs.map(t => t.id), ["catalog"]);
  for (const removed of ["orders", "reviews"]) {
    assert.equal(shopView(s, "s", removed).tab, "catalog");
    assert.equal(shopView(s, "me", removed).tab, "catalog");
  }
});

test("shopping menu access does not expand personal messaging between roles", () => {
  for (const kind of ["team", "customer", "reseller"]) {
    const me = { id: "me", kind };
    assert.equal(shopChatMode(me, { ...me, shopBot: true }), null);
    for (const other of ["team", "customer", "reseller"]) {
      const seller = { id: "shop", kind: other, shopBot: true };
      const personal = kind === "customer" || other === "customer" || (kind === "team" && other === "team");
      assert.equal(canMessageSeller(me, seller), personal);
      assert.equal(shopChatMode(me, seller), personal ? "personal" : "shopping");
      assert.equal(shopChatMode(me, { ...seller, shopBot: false }), personal ? "personal" : null);
    }
  }
});

test("plan price, order limits and live stock control checkout", () => {
  assert.equal(firstPlanId(item), "2");
  assert.equal(offer(item, "1").available, false);
  assert.equal(offer(item, "invalid").available, false);
  assert.equal(offer(item, "").available, false);
  assert.equal(cartLine([item], line).amount, 298.47);
  for (const patch of [{ availableQty: 2 }, { online: false }, { merchantId: "other" }, { side: "buy" }, { plans: [] }, { maxAmount: 200 }]) {
    assert.equal(cartLine([{ ...item, ...patch }], line).valid, false);
  }
  const simple = { ...item, plans: [], price: 49.5 };
  assert.equal(offer(simple, "").min, 2);
  assert.equal(cartLine([simple], { ...line, planId: "", qty: 1 }).valid, false);
  assert.equal(cartLine([simple], { ...line, planId: "", qty: 2 }).amount, 99);
});
