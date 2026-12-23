// Only run against a disposable loopback API with the seeded, verified reseller.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const enabled = process.env.P2P_PURCHASE_TEST === "true";
test("verified seller → purchase with proof → release → private, repeatable product download", {skip: !enabled}, async t => {
  const origin = new URL(process.env.API_URL);
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname));
  const url = origin.origin + "/api/v1";
  const request = (token, path, body) => fetch(url + path, {
    redirect: "error", method: body ? "POST" : "GET",
    headers: { ...(token && {authorization: "Bearer " + token}), ...(body && !(body instanceof FormData) && {"content-type": "application/json"}) },
    body: body instanceof FormData ? body : JSON.stringify(body),
  });
  async function json(token, path, body) {
    const r = await request(token, path, body);
    const data = await r.json();
    assert.ok(r.ok, (body?.type ?? path) + " " + r.status + " " + (data.error ?? ""));
    return data;
  }
  const act = async (token,type,payload) => (await json(token,"/actions",{type,payload})).result;
  const state = token => json(token,"/p2p");
  const login = async (email,password="demo123") => (await json(null,"/auth/login",{email,password})).accessToken;
  const upload = async (token, name, bytes, type="text/plain") => {
    const data = new FormData();
    data.append("file", new Blob([bytes], {type}), name);
    return (await json(token, "/files", data)).id;
  };
  const seller = await login("kiran@techhub.in");
  const market = await state(seller);
  assert.ok(market.merchants.find(x=>x.id===market.meId)?.verified);
  const email = "qa-"+randomUUID()+"@example.invalid", password = randomUUID();
  const buyer = (await json(null,"/auth/signup",{name:"Purchase QA", email, password})).accessToken;
  assert.ok(buyer);
  const other = await login("rahul@example.in");
  await act(seller,"p2p.payTo",{upi:"qa@sample", accountName:"TechHub Traders"});
  const destination = { upi: "qa@sample", bank: "000000123456 TEST0000001", accountName: "TechHub Traders" };
  const offer = {side:"sell", product:"Paise test", price:99.49, totalQty:3,
    minAmount:99.49, maxAmount:298.47, payments:["UPI","IMPS","Bank transfer"], payWindowMin:15};
  const status = async (token,type,payload) => (await request(token,"/actions",{type,payload})).status;
  await t.test("only configured methods are public and the payee stays fixed during an order", async () => {
    assert.equal(await status(seller,"p2p.ad.create",offer),400);
    await act(seller,"p2p.payTo",destination);
    assert.equal(await status(seller,"p2p.ad.create",{...offer,price:99.489}),400);
    const adId = await act(seller,"p2p.ad.create",offer);
    const address = async () => (await state(buyer)).merchants.find(m => m.id === market.meId).payTo;
    assert.equal(await address(),undefined);
    for (const paymentMethod of offer.payments) {
      const id = await act(buyer,"p2p.order",{adId,qty:3,paymentMethod,amount:1});
      const order = (await state(buyer)).orders.find(o => o.id === id);
      assert.equal(order.amount,298.47);
      const method = paymentMethod === "UPI" ? "upi" : "bank";
      assert.deepEqual(await address(), { accountName: destination.accountName, [method]: destination[method] });
      assert.equal(await status(seller,"p2p.payTo",{...destination,[method]:undefined}),409);
      assert.equal(await status(seller,"p2p.payTo",{...destination,accountName:"Changed"}),409);
      await act(buyer,"p2p.cancel",{id});
      assert.equal(await address(),undefined);
    }
    await act(seller,"p2p.payTo",{...destination,upi:undefined});
    assert.deepEqual((await state(buyer)).ads.find(a => a.id === adId).payments,["IMPS","Bank transfer"]);
    assert.equal(await status(buyer,"p2p.order",{adId,qty:1,paymentMethod:"UPI"}),409);
    await act(seller,"p2p.payTo",destination);
  });
  const bytes = Buffer.from("PingPingMe digital product\n"+randomUUID()+"\n");
  const filename = "QA Study Notes.txt";
  const file = await upload(seller,filename,bytes);
  const filePath = "/files/"+file;
  const adId = await act(seller,"p2p.ad.create",{side:"sell", product:"QA Study Notes", price:99, totalQty:1,
    minAmount:99,maxAmount:99,payments:["UPI"],payWindowMin:15,delivery:"auto",deliveryFile:file,askEmail:true});
  const listing = async () => (await state(buyer)).ads.find(a=>a.id===adId);
  const product = await listing();
  assert.equal(product.autoDelivery,true);
  assert.equal(product.delivery,undefined);
  assert.equal((await request(buyer,filePath)).status,404);
  const payload = {adId,qty:1,paymentMethod:"UPI",email};
  const order = async id => (await state(buyer)).orders.find(o=>o.id===id);
  await t.test("only the seller can add 2 hours or 2 days once per unpaid order", async () => {
    for (const hours of [2, 48]) {
      const id = await act(buyer, "p2p.order", payload);
      const before = await order(id);
      assert.equal(before.paymentExtensionHours, 0);
      assert.equal(await status(buyer, "p2p.extendPayment", { id, hours }), 403);
      assert.equal(await status(other, "p2p.extendPayment", { id, hours }), 404);
      for (const invalid of [0, 24, "2", -2, 72]) {
        assert.equal(await status(seller, "p2p.extendPayment", { id, hours: invalid }), 400);
      }
      const results = await Promise.all([1, 2].map(() => status(seller, "p2p.extendPayment", { id, hours })));
      assert.deepEqual(results.sort(), [200, 409]);
      assert.equal(await status(seller, "p2p.extendPayment", { id, hours: hours === 2 ? 48 : 2 }), 409);
      const after = await order(id);
      assert.equal(after.paymentExtensionHours, hours);
      assert.equal(after.expiresAt, before.expiresAt + hours * 3600000);
      assert.equal(after.amount, before.amount);
      assert.equal(after.status, "pending_payment");
      assert.equal(after.messages.length, before.messages.length + 1);
      assert.equal(after.messages.at(-1).from, "system");
      assert.match(after.messages.at(-1).text, hours === 2 ? /2 hours/ : /2 days/);
      assert.equal((await state(seller)).orders.find(o => o.id === id).expiresAt, after.expiresAt);
      assert.equal((await listing()).availableQty, 0);
      await act(buyer, "p2p.cancel", { id });
      assert.equal((await listing()).availableQty, 1);
      assert.equal(await status(seller, "p2p.extendPayment", { id, hours }), 409);
    }
  });
  await t.test("activation email, stock hold and cancellation", async () => {
    assert.equal((await request(buyer,"/actions",{type:"p2p.order",payload:{...payload,email:""}})).status,400);
    const cancelId = await act(buyer,"p2p.order",payload);
    assert.equal((await listing()).availableQty,0);
    await act(buyer,"p2p.cancel",{id:cancelId});
    assert.equal((await listing()).availableQty,1);
    assert.equal((await order(cancelId)).delivery, undefined);
    assert.equal((await request(buyer,filePath)).status,404);
  });
  await t.test("cancelled dispute keeps the product private, including its direct URL", async () => {
    const admin = await login("nisha@company.in");
    const disputed = await act(buyer, "p2p.order", payload);
    await act(buyer, "p2p.paid", { id: disputed });
    assert.equal(await status(seller, "p2p.extendPayment", { id: disputed, hours: 2 }), 409);
    await act(seller, "p2p.appeal", { id: disputed, reason: "No test payment received" });
    assert.equal((await order(disputed)).delivery, undefined);
    assert.equal((await request(buyer, filePath)).status, 404);
    assert.equal((await request(admin, filePath)).status, 404);
    await act(admin, "p2p.resolveAppeal", { id: disputed, outcome: "cancel", note: "No test receipt" });
    assert.equal((await order(disputed)).status, "cancelled");
    assert.equal((await listing()).availableQty, 1);
    assert.equal((await request(buyer, filePath)).status, 404);
  });
  const id = await act(buyer,"p2p.order",payload);
  const pending = await order(id);
  assert.equal(pending.status,"pending_payment");
  assert.equal(pending.amount,99);
  assert.equal(pending.buyerEmail,email);
  assert.equal(pending.delivery,undefined);
  assert.equal((await request(buyer,filePath)).status,404);
  assert.equal((await request(seller,"/actions",{type:"p2p.release",payload:{id}})).status,409);
  const proof = await upload(buyer,"sample-proof.png",Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==","base64"),"image/png");
  await act(buyer,"p2p.paid",{id,proof});
  assert.equal(await status(seller,"p2p.payTo",{...destination,upi:"changed@sample"}),409);
  assert.equal(await status(buyer,"p2p.paid",{id}),409);
  const paid = await order(id);
  assert.equal(paid.status,"paid");
  assert.equal(paid.delivery,undefined);
  assert.equal((await request(buyer,filePath)).status,404);
  const incoming = (await state(seller)).orders.find(o=>o.id===id);
  assert.equal(incoming.proof.id,proof);
  assert.equal((await request(seller,"/files/"+proof)).status,200);
  assert.equal((await request(other,"/files/"+proof)).status,404);
  const updated = await upload(seller,"Revision.txt",Buffer.from("updated contents"));
  await act(seller,"p2p.ad.options",{id:adId,delivery:"auto",deliveryFile:updated});
  await act(seller,"p2p.release",{id});
  await act(seller,"p2p.payTo",{...destination,upi:"changed@sample"});
  const done = await order(id);
  assert.equal(done.status,"completed");
  assert.equal(done.delivery.file.id,file);
  assert.equal(done.delivery.file.name,filename);
  assert.equal((await request(buyer,"/files/"+updated)).status,404);
  assert.equal((await request(other,filePath)).status,404);
  assert.equal((await request(null,filePath)).status,401);
  assert.equal((await request(seller,"/actions",{type:"p2p.release",payload:{id}})).status,409);
  for (const session of [buyer, await login(email,password)]) {
    const downloaded=await request(session,filePath);
    assert.equal(downloaded.status,200);
    assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()),bytes);
  }
  t.diagnostic("Private file matched the original byte-for-byte on purchase and re-login.");
});
