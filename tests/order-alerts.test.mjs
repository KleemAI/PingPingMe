import { test } from "node:test";
import assert from "node:assert/strict";
import { createOrderAlerts, openOrderId, orderNotice, startOrderAlertTimeout } from "../mobile/src/shared/orderAlerts.ts";

function device() {
  const alerts = createOrderAlerts();
  const ringing = new Set();
  const starts = [];
  alerts.subscribe(o => { starts.push(o.id); ringing.add(o.id); }, id => ringing.delete(id));
  return { alerts, ringing, starts };
}

test("an order rings once and viewing it stops only that order on both devices", () => {
  const phone = device(), web = device();
  phone.alerts.connect(web.alerts.dismiss);
  for (const d of [phone, web]) {
    d.alerts.receive({ id: "one" });
    d.alerts.receive({ id: "two" });
    d.alerts.receive({ id: "one" });
    assert.equal(d.alerts.claimPush("one"), false);
    assert.deepEqual([...d.ringing], ["one", "two"]);
  }
  phone.alerts.view(openOrderId("/p2p/order/one"));
  phone.alerts.view(openOrderId("/p2p/orders"));
  for (const d of [phone, web]) {
    d.alerts.receive({ id: "one" });
    assert.deepEqual(d.starts, ["one", "two"]);
    assert.deepEqual([...d.ringing], ["two"]);
  }
});

test("opening from a notification before socket authentication prevents delayed rings", () => {
  const phone = device(), web = device();
  web.alerts.receive({ id: "one" });
  phone.alerts.view(openOrderId("/m/p2p/order/one/"));
  phone.alerts.connect(web.alerts.dismiss);
  assert.equal(web.ringing.size, 0);
  phone.alerts.receive({ id: "one" });
  assert.equal(phone.alerts.claimPush("one"), false);
  assert.equal(phone.alerts.claimPush("two"), true);
  phone.alerts.receive({ id: "two" });
  assert.deepEqual(phone.starts, []);
  assert.equal(openOrderId("/p2p/orders"), undefined);
});

test("payment or cancellation ends the ring, chat and new notices don't", () => {
  const d = device();
  d.alerts.receive({ id: "one" });
  for (const kind of ["message", "new", "appeal"]) {
    d.alerts.notice({ data: { type: "p2p-order", id: "one", kind } });
    assert.ok(d.ringing.has("one"));
  }
  d.alerts.notice({ data: { type: "p2p-order", id: "one" } });
  d.alerts.receive({ id: "expired", expiresAt: Date.now() - 100 });
  assert.equal(d.ringing.size, 0);
});

test("the banner and ringtone expire at 30 seconds and the missed notification stays tappable", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const d = device();
  const order = { id: "one", buyerName: "Sam", ref: "P2P-1", product: "Book", qty: 2, amount: 250 };
  d.alerts.receive(order);
  const notification = orderNotice(order);
  assert.equal(notification.title, "New order · P2P-1");
  assert.equal(notification.body, "Sam ordered 2 × Book · ₹250");
  assert.deepEqual(notification.data, { type: "p2p-order", kind: "new", id: "one" });
  startOrderAlertTimeout(() => d.ringing.clear());
  t.mock.timers.tick(29_999);
  assert.ok(d.ringing.has("one"));
  d.alerts.receive(order);
  t.mock.timers.tick(1);
  assert.equal(d.ringing.size, 0);
  assert.ok(d.alerts.unread("one"));
  d.alerts.view(notification.data.id);
  assert.equal(d.alerts.unread("one"), false);
});

test("stopping early cancels the old deadline so a later alert gets its own 30 seconds", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const stop = startOrderAlertTimeout(() => assert.fail("stale timer fired"));
  t.mock.timers.tick(10_000);
  stop();
  let ringing = true;
  startOrderAlertTimeout(() => { ringing = false; });
  t.mock.timers.tick(20_000);
  assert.ok(ringing);
  t.mock.timers.tick(10_000);
  assert.equal(ringing, false);
});
