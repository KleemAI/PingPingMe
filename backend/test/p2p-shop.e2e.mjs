// Run with P2P_SHOP_TEST=true and API_URL pointing at a disposable, demo-seeded API.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

test("personal shop visibility, private cart, checkout and live stock", { skip: process.env.P2P_SHOP_TEST !== "true" }, async () => {
  const origin = new URL(process.env.API_URL);
  assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname));
  async function api(token, endpoint, data, expected = 200) {
    const response = await fetch(origin.origin + "/api/v1/" + endpoint, {
      method: data ? "POST" : "GET", redirect: "error",
      headers: { "Content-Type": "application/json", ...(token && { authorization: "Bearer " + token }) },
      body: JSON.stringify(data),
    });
    const reply = await response.json();
    assert.equal(response.status, expected, (data?.type || endpoint) + " " + (reply.error ?? ""));
    return reply;
  }
  const action = async (token, type, payload, status = 200) => (await api(token, "actions", { type, payload }, status)).result;
  const login = async email => (await api(null, "auth/login", { email, password: "demo123" })).accessToken;
  const seller = await login("sneha@company.in");
  const buyer = await login("rahul@example.in");
  const other = (await api(null, "auth/signup", { name: "Other Buyer", email: randomUUID() + "@example.invalid", password: randomUUID() }, 201)).accessToken;
  const sellerId = (await api(seller, "p2p")).meId;
  await action(seller, "p2p.payTo", { upi: "studio@test", accountName: "Paper Studio" });
  const search = async () => (await api(buyer, "people/search?q=Sneha")).people.find(p => p.id === sellerId);
  await action(buyer, "pm.send", { userId: sellerId, text: "Do you sell templates?" });
  const peer = async () => (await api(buyer, "people")).chats.find(c => c.with.id === sellerId).with;
  const profile = { product: "Portfolio kit", category: "Templates", price: 99.49, totalQty: 3, minAmount: 99.49, maxAmount: 900, payments: ["UPI"], payWindowMin: 15 };
  const wanted = await action(seller, "p2p.ad.create", { ...profile, product: "Camera", side: "buy" });
  assert.equal((await peer()).hasCatalog, undefined, "buy requests alone are not a shop");
  const adId = await action(seller, "p2p.ad.create", { ...profile, side: "sell", plans: [
    { label: "Basic", price: 99.49 }, { label: "Extended", price: 199 }, { label: "Studio", price: 249, soldOut: true }] });
  assert.equal((await search()).hasCatalog, true);
  assert.equal((await peer()).hasCatalog, true);
  const set = (tok, qty, status = 200, planId = "pl1", productId = adId) =>
    action(tok, "p2p.cart.set", { adId: productId, qty, planId, sellerId: "ignored" }, status);
  const cart = async token => (await api(token, "p2p")).cart.filter(x => x.adId === adId);
  const stock = async () => (await api(buyer, "p2p")).ads.find(a => a.id === adId)?.availableQty;
  await set(seller, 1, 409);
  await set(buyer, 1, 409, "", wanted);
  await set(buyer, 1, 409, "pl3");
  await set(buyer, 1, 400, "invalid");
  await set(buyer, -1, 400);
  await set(buyer, 1);
  await set(buyer, 2);
  await set(buyer, 2, 409, "pl2");
  await set(buyer, 1, 200, "pl2");
  assert.equal(await stock(), 3);
  assert.deepEqual(await cart(other), []);
  assert.deepEqual(await cart(seller), []);
  assert.deepEqual((await cart(buyer))[0], { adId, sellerId, planId: "pl1", qty: 2 });
  const purchase = { adId, planId: "pl1", qty: 2, paymentMethod: "UPI", fromCart: true };
  await action(other, "p2p.order", purchase, 409);
  await action(buyer, "p2p.order", { ...purchase, qty: 1 }, 409);
  assert.equal((await cart(buyer)).length, 2);
  const id = await action(buyer, "p2p.order", purchase);
  assert.equal(await stock(), 1);
  const state = await api(buyer, "p2p");
  assert.equal(state.orders.find(o => o.id === id).amount, 198.98);
  assert.deepEqual(await cart(buyer), [{ adId, sellerId, planId: "pl2", qty: 1 }]);
  await action(buyer, "p2p.cancel", { id, expectedStatus: "pending_payment", confirmed: true });
  assert.equal(await stock(), 3);
  // Only the explicit chat confirmation reserves stock. The same checkout
  // retried in parallel or after a disconnect must return the same receipt.
  const confirm = { adId, sellerId, requestId: randomUUID(), planId: "pl2", qty: 1,
    price: 199, paymentMethod: "UPI", fromCart: true };
  await action(buyer, "p2p.chat.order", { ...confirm, sellerId: "another" }, 409);
  await action(buyer, "p2p.chat.order", { ...confirm, price: 1 }, 409);
  await action(buyer, "p2p.chat.order", { ...confirm, planId: "pl3" }, 409);
  assert.equal(await stock(), 3);
  const [first, repeat] = await Promise.all([1, 2].map(() => action(buyer, "p2p.chat.order", confirm)));
  assert.deepEqual(first, repeat);
  assert.match(first.ref, /^P2P-/);
  assert.equal(first.status, "pending_payment");
  assert.equal(first.amount, 199);
  assert.equal(await stock(), 2);
  assert.deepEqual(await cart(buyer), []);
  await action(other, "p2p.chat.order", confirm, 409);
  await action(buyer, "p2p.chat.order", { ...confirm, qty: 2 }, 409);
  await action(seller, "p2p.cancel", { id: first.id, expectedStatus: "pending_payment", confirmed: true });
  assert.equal(await stock(), 3);
  await set(buyer, 1, 200, "pl2");
  await action(seller, "p2p.ad.toggle", { id: adId });
  assert.equal(await stock(), undefined);
  assert.equal((await search()).hasCatalog, undefined);
  assert.equal((await peer()).hasCatalog, undefined);
  await set(buyer, 1, 409);
  await set(buyer, 0, 200, "pl2");
  assert.deepEqual(await cart(buyer), []);

  // Bot steps stay private until the server accepts the reviewed order.
  await action(seller, "p2p.ad.toggle", { id: adId });
  const turn = (actionName, previousId, args = {}, status = 200, who = buyer) =>
    action(who, "p2p.shop.turn", { sellerId, action: actionName, previousId, ...args }, status);
  const thread = async (token, id) => (await api(token, "people")).chats.find(c => c.id === id)?.messages ?? [];
  const catalog = await turn("catalog");
  const start = catalog;
  assert.equal((await thread(buyer, start.chatId)).at(-1).shopCard.kind, "catalog");
  const product = await turn("choose", catalog.messageId, { index: 0 });
  await turn("choose", catalog.messageId, { index: 0 }, 409);
  await turn("choose", product.messageId, { index: 2 }, 400);
  await turn("choose", product.messageId, { index: 1 }, 409, other);
  const plan = await turn("choose", product.messageId, { index: 1 });
  await turn("quantity", plan.messageId, { qty: 4 }, 400);
  await turn("save", plan.messageId, { qty: 2 });
  assert.equal(await stock(), 3);
  const bag = await turn("cart");
  const review = await turn("choose", bag.messageId, { index: 0 });
  const reviewed = (await thread(buyer, start.chatId)).at(-1);
  assert.equal(reviewed.shopCard.kind, "review");
  assert.equal(reviewed.shopCard.item.qty, 2);
  assert.equal((await thread(seller, start.chatId)).filter(m => m.shopCard).length, 0);
  const [receipt, retry] = await Promise.all([1, 2].map(() => turn("confirm", review.messageId, { qty: 1, price: 1 })));
  assert.deepEqual(retry, receipt);
  assert.equal(await stock(), 1);
  assert.deepEqual(await cart(buyer), []);
  const orders = (await api(seller, "p2p")).orders.filter(o => o.id === receipt.orderId);
  assert.equal(orders.length, 1);
  assert.equal(orders[0].amount, 398);
  const sellerCards = (await thread(seller, start.chatId)).filter(m => m.shopCard);
  assert.equal(sellerCards.length, 1);
  assert.equal(sellerCards[0].shopCard.orderId, receipt.orderId);
  assert.equal((await thread(buyer, start.chatId)).at(-1).shopCard.orderId, receipt.orderId);
  await action(seller, "p2p.cancel", { id: receipt.orderId, expectedStatus: "pending_payment", confirmed: true });
  await action(seller, "p2p.shop.toggle", { enabled: false });
  assert.equal((await search()).hasCatalog, undefined);
  await turn("catalog", null, {}, 404);
  await action(buyer, "pm.send", { userId: sellerId, text: "Hello seller" });
  assert.equal((await thread(seller, start.chatId)).at(-1).text, "Hello seller");
  await action(seller, "p2p.shop.toggle", { enabled: true });
  assert.equal((await search()).hasCatalog, true);
  await action(seller, "pm.block", { userId: (await api(buyer, "p2p")).meId });
  await turn("catalog", null, {}, 404);
  await action(seller, "pm.unblock", { userId: (await api(buyer, "p2p")).meId });

  // A reseller's products are buyable from every role. Only a customer can
  // open a personal conversation with a reseller.
  const kiran = await login("kiran@techhub.in");
  const merchant = (await api(kiran, "p2p")).meId;
  await action(kiran, "p2p.payTo", { upi: "shop@test", accountName: "Demo shop" });
  const listing = await action(kiran, "p2p.ad.create", {
    ...profile, product: "Design tools", side: "sell", totalQty: 12,
    plans: [{ label: "Monthly", price: 100 }, { label: "Yearly", price: 250 }],
  });
  const admin = await login("nisha@company.in");
  const agent = await login("arjun@company.in");
  const reseller = await login("lata@greenleaf.in");
  const shop = (token, actionName, previousId, args = {}, status = 200) =>
    action(token, "p2p.shop.turn", { sellerId: merchant, action: actionName, previousId, ...args }, status);
  await shop(kiran, "catalog", null, {}, 400);
  for (const who of [admin, agent, reseller, buyer]) {
    const direct = who === buyer;
    const me = (await api(who, "p2p")).meId;
    const pm = () => action(who, "pm.send", { userId: merchant, text: "Hello" }, 404);
    const messages = async token => (await api(token, "people")).shopChats
      .find(c => c.buyerId === me && c.sellerId === merchant)?.messages ?? [];
    const preview = await api(who, "p2p/catalog/" + merchant);
    assert.ok(preview.some(p => p.value === listing && !p.disabled));
    if (!direct) {
      await shop(who, "product", null, { adId }, 409);
      const picked = await shop(who, "product", null, { adId: listing });
      assert.equal(picked.shopMessage.shopCard.kind, "plans");
      assert.equal((await messages(kiran)).length, 0);
    }
    const hit = (await api(who, "search?q=Kiran&type=all")).hits.find(h => h.id === merchant);
    assert.equal(hit?.target.kind, direct ? "person" : "shop");
    const picker = (await api(who, "people/search?q=Kiran&shops=1")).people.find(p => p.id === merchant);
    assert.equal(picker?.hasCatalog, true);
    assert.equal(!!picker.shopOnly, !direct);
    if (!direct) {
      await pm();
      assert.ok(!(await api(who, "people/search?q=Kiran")).people.some(p => p.id === merchant));
    }
    await shop(who, "hi", null, {}, 400);
    const say = (token, text, code = 200, data = {}) => action(token, "p2p.shop.message",
      { sellerId: merchant, buyerId: me, text, ...data }, code);
    if (!direct) {
      await say(kiran, "Unsolicited contact", 404);
      await say(other, "Spoofed request", 404);
      await say(who, "Hi", 200, { authorId: merchant, receipt: { orderId: "forged" } });
      assert.equal((await messages(kiran))[0].direction, "in");
      assert.equal((await messages(kiran))[0].shopCard, null);
      await say(kiran, "Welcome");
      assert.equal((await messages(who)).at(-1).text, "Welcome");
      assert.equal((await messages(who)).at(-1).direction, "in");
      assert.equal((await messages(other)).length, 0);
    } else await say(who, "Use the existing conversation", 404);
    const list = await shop(who, "catalog", null, { shoppingOnly: !direct });
    if (direct) assert.ok(list.chatId);
    else {
      assert.equal(list.chatId, undefined);
      assert.equal(list.shopMessage.shopCard.kind, "catalog");
      await shop(who, "choose", list.messageId, { index: 99 }, 400);
    }
    const plans = await shop(who, "choose", list.messageId, { index: 0 });
    const quantity = await shop(who, "choose", plans.messageId, { index: 1 });
    const review = await shop(who, "quantity", quantity.messageId, { qty: 2 });
    if (!direct) {
      assert.equal(review.shopMessage.shopCard.item.adId, listing);
      assert.equal((await messages(kiran)).length, 2, "No private checkout steps in the seller chat");
      await say(who, "Is this in stock?");
      await say(kiran, "Yes");
      await shop(who === admin ? agent : admin, "confirm", review.messageId, {}, 409);
      await shop(who, "confirm", plans.messageId, {}, 409);
    }
    const placed = await shop(who, "confirm", review.messageId, { price: 1, qty: 99, shoppingOnly: false });
    assert.deepEqual(await shop(who, "confirm", review.messageId), placed);
    const order = (await api(kiran, "p2p")).orders.find(o => o.id === placed.orderId);
    assert.equal(order.buyerId, me);
    assert.equal(order.amount, 500);
    assert.equal(order.status, "pending_payment");
    if (!direct) {
      assert.equal(placed.shopMessage.shopCard.orderId, order.id);
      assert.equal((await messages(kiran)).filter(m => m.shopCard).length, 1);
      assert.equal((await messages(kiran)).at(-1).shopCard.orderId, order.id);
      await pm();
      assert.ok(!(await api(who, "people")).chats.some(c => c.with.id === merchant));
      assert.ok(!(await api(kiran, "people")).chats.some(c => c.with.id === me));
    } else assert.equal((await thread(kiran, list.chatId)).at(-1).shopCard.orderId, order.id);

    if (who === admin || direct) {
      const timeline = token => direct ? thread(token, list.chatId) : messages(token);
      await action(who, "p2p.paid", { id: order.id });
      const paid = (await timeline(who)).at(-1);
      assert.equal(paid.shopCard.kind, "order");
      assert.match(paid.shopCard.details, /Awaiting release/);
      await action(who, "p2p.release", { id: order.id }, 403);
      await action(kiran, "p2p.release", { id: order.id });
      await action(kiran, "p2p.release", { id: order.id }, 409);
      for (const viewer of [who, kiran]) {
        const feed = await timeline(viewer);
        const events = feed.filter(m => m.shopCard?.orderId === order.id);
        assert.deepEqual(events.map(m => m.shopCard.kind), ["order", "released"]);
        assert.doesNotMatch(events[0].shopCard.details, /pending/i);
        const release = events[1];
        assert.equal(release.text, "Order completed · " + order.ref);
        assert.match(release.shopCard.details, /2 units of Design tools · Yearly released/);
        assert.equal(release.id, (await timeline(viewer)).at(-1).id);
        if (direct) assert.equal(release.authorId, merchant);
        else assert.equal(release.direction, viewer === kiran ? "out" : "in");
      }
      assert.ok(!(await messages(other)).some(m => m.shopCard?.orderId === order.id));
      assert.deepEqual(await shop(who, "confirm", review.messageId), placed);
    }
  }
  assert.equal((await api(kiran, "p2p")).ads.find(a => a.id === listing).availableQty, 4);
  const file = new FormData();
  file.append("file", new Blob(["Sample question"], { type: "text/plain" }), "question.txt");
  const uploaded = await fetch(origin.origin + "/api/v1/files", { method: "POST", headers: { authorization: "Bearer " + admin }, body: file });
  assert.equal(uploaded.status, 200);
  const attachment = await uploaded.json();
  const buyerId = (await api(admin, "p2p")).meId;
  const message = { buyerId, sellerId: merchant, attachments: [attachment.id] };
  await action(admin, "p2p.shop.message", message);
  const sellerThread = (await api(kiran, "people")).shopChats.find(c => c.buyerId === buyerId);
  assert.equal(sellerThread.messages.at(-1).attachments[0].id, attachment.id);
  const download = token => fetch(origin.origin + "/api/v1/files/" + attachment.id, { headers: { authorization: "Bearer " + token } });
  assert.equal(await (await download(kiran)).text(), "Sample question");
  assert.equal((await download(agent)).status, 404);
  assert.equal((await download(other)).status, 404);
  await action(kiran, "p2p.shop.message", message, 403);
  await action(kiran, "p2p.shop.toggle", { enabled: false });
  assert.deepEqual(await api(admin, "p2p/catalog/" + merchant), []);
  await shop(admin, "catalog", null, {}, 404);
  assert.ok(!(await api(admin, "search?q=Kiran&type=all")).hits.some(hit => hit.target.kind === "shop" && hit.id === merchant));
  await action(kiran, "p2p.shop.toggle", { enabled: true });
});
