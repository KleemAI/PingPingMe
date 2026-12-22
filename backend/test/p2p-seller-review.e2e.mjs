// Requires a disposable demo database and the local SMTP sink port below, never a real mailbox.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { io } from "socket.io-client";

const enabled = process.env.P2P_REVIEW_TEST === "true" && process.env.P2P_FACE_CAMERA === "true";
const api = process.env.API_URL + "/api/v1";
const path = "/p2p/reviews";
const ad = { side: "sell", product: "Review sample", price: 100, totalQty: 1, minAmount: 100, maxAmount: 100, payments: ["UPI"], payWindowMin: 15 };
const auth = token => ({ authorization: "Bearer " + token });
const get = (token, url) => fetch(api + url, { headers: auth(token) });
const post = (token, url, body, method = "POST") => fetch(api + url, {
  method, headers: { ...auth(token), "content-type": "application/json" }, body: JSON.stringify(body),
});
const act = (token, type, payload) => post(token, "/actions", { type, payload });
const state = async token => (await get(token, "/p2p")).json();
const login = async email => {
  const res = await post("", "/auth/login", { email, password: "demo123" });
  assert.equal(res.status, 200);
  return (await res.json()).accessToken;
};
const upload = (token, count = 1, valid = true, consent = true) => {
  const data = new FormData();
  if (consent) data.append("consent", "true");
  data.append("identity", new Blob([valid ? "%PDF-1.4\nSAMPLE ID\n%%EOF" : "bad"], { type: "application/pdf" }), "private-example.pdf");
  for (let i = 0; i < count; i++) data.append("statement", new Blob(["%PDF-1.4\nSAMPLE MONTH " + i + "\n%%EOF"], { type: "application/pdf" }), "month.pdf");
  return fetch(api + path, { method: "POST", headers: auth(token), body: data });
};
const approve = { action: "approve", identityChecked: true, statementChecked: true };

function smtp(receipts) {
  return createServer(socket => {
    socket.setEncoding("utf8");
    socket.write("220 localhost test SMTP\r\n");
    let input = "", body = "", recipient = "", data = false;
    socket.on("data", chunk => {
      input += chunk;
      while (input.includes("\r\n")) {
        const i = input.indexOf("\r\n"), line = input.slice(0, i);
        input = input.slice(i + 2);
        if (data && line !== ".") { body += line + "\n"; continue; }
        if (data) {
          data = false;
          receipts.push({ recipient, body });
          socket.write("250 OK\r\n");
        } else if (line.startsWith("EHLO")) socket.write("250-localhost\r\n250 AUTH PLAIN\r\n");
        else if (line.startsWith("AUTH")) socket.write("235 OK\r\n");
        else if (line === "DATA") { data = true; socket.write("354 Ready\r\n"); }
        else if (line === "QUIT") socket.end("221 Bye\r\n");
        else {
          if (line.startsWith("RCPT TO:")) recipient = line;
          socket.write("250 OK\r\n");
        }
      }
    });
  });
}

test("manual seller review, corrections, confirmation and publication", { skip: !enabled }, async t => {
  assert.equal(process.env.API_URL, "http://127.0.0.1:4663");
  assert.equal(process.env.SMTP_HOST, "127.0.0.1");
  assert.ok(["26524", "26525"].includes(process.env.SMTP_PORT));
  const receipts = [];
  const sink = smtp(receipts);
  t.after(() => sink.close());
  const admin = await login("nisha@company.in");
  let agent = await login("arjun@company.in");
  let db;
  if (process.env.P2P_REVIEW_FIXTURE === "true") {
    assert.equal(process.env.NODE_ENV, "test");
    const url = new URL(process.env.DATABASE_URL);
    assert.equal(url.hostname, "127.0.0.1");
    assert.match(url.pathname, /^\/qa_review_[a-f0-9]+$/);
    assert.equal(url.search, "");
    const pg = (await import("pg")).default;
    db = new pg.Client({ connectionString: url.href });
    await db.connect();
    t.after(() => db.end());
  }
  let customer;
  const applicant = db ? "application@example.invalid" : "rahul@example.in";
  if (db) {
    const signupMail = smtp(receipts);
    await new Promise((resolve, reject) => signupMail.once("error", reject).listen(Number(process.env.SMTP_PORT), "127.0.0.1", resolve));
    try {
      const signup = await post("", "/auth/signup", { email: applicant, name: "Test Seller", password: "Sample-test-2026" });
      assert.equal(signup.status, 201);
      const result = await signup.json();
      assert.equal(result.needsVerification, true);
      assert.equal(result.accessToken, undefined);
      assert.equal(result.devCode, undefined);
      const code = receipts.pop()?.body.match(/\n(\d{6})\n/)?.[1];
      assert.ok(code);
      const confirmed = await post("", "/auth/verify-email", { email: applicant, code });
      assert.equal(confirmed.status, 200);
      customer = (await confirmed.json()).accessToken;
      assert.ok(customer);
    } finally { signupMail.close(); }
  } else customer = await login(applicant);
  const reseller = await login("farhan@metroelec.in");
  if (db) {
    for (const password of [undefined, "short", "welcome123", "界".repeat(25)]) {
      const bad = await act(admin, "reseller.create", { email: "new@example.invalid", password });
      assert.equal(bad.status, 400);
      assert.match((await bad.json()).error, /password|8 characters/i);
    }
    const otherSession = await login("arjun@company.in");
    const change = newPassword => act(agent, "me.password", { currentPassword: "demo123", newPassword });
    assert.equal((await change("short")).status, 400);
    assert.equal((await get(otherSession, "/p2p")).status, 200);
    assert.equal((await change("Example-agent-2026")).status, 200);
    for (const token of [agent, otherSession]) assert.equal((await get(token, "/p2p")).status, 401);
    agent = (await (await post("", "/auth/login", { email: "arjun@company.in", password: "Example-agent-2026" })).json()).accessToken;
    assert.ok(agent);
  }
  const notices = new Map();
  for (const token of [customer, reseller, admin]) {
    const socket = io(process.env.API_URL, { auth: { token }, transports: ["websocket"], reconnection: false });
    t.after(() => socket.close());
    notices.set(token, []);
    socket.on("notice", notice => {
      if (notice.data?.type === "p2p-verification") notices.get(token).push(notice);
    });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Socket not ready")), 6000);
      socket.once("ready", () => { clearTimeout(timer); resolve(); });
      socket.once("connect_error", reject);
    });
  }
  assert.equal((await upload(admin)).status, 403);
  assert.equal((await upload(customer)).status, 409);
  const queue = async () => (await state(admin)).sellerApplications;
  for (const seller of [customer, reseller]) {
    const email = seller === customer ? applicant : "farhan@metroelec.in";
    const { meId } = await state(seller);
    const other = seller === customer ? reseller : customer;
    const { result: id } = await (await act(seller, "p2p.ad.create", ad)).json();
    assert.ok(id);
    const visible = async () => (await state(other)).ads.some(a => a.id === id);
    assert.equal(await visible(), false);
    assert.equal((await upload(seller)).status, 409);
    if (seller === customer) {
      assert.equal((await act(agent, "customer.verify", { id: meId })).status, 403);
      assert.equal((await act(admin, "customer.verify", { id: meId })).status, 409);
      assert.equal((await post(admin, "/customers/" + meId + "/verification", { verified: true }, "PATCH")).status, 409);
    }
    const attempt = (await (await act(seller, "p2p.face.camera", { step: "begin" })).json()).result;
    await new Promise(resolve => setTimeout(resolve, 1100));
    assert.equal((await act(seller, "p2p.face.camera", { step: "finish", attempt, result: "passed" })).status, 200);
    const expire = async () => db.query("UPDATE p2p_test_camera_checks SET started_at=now()-interval '31 minutes' WHERE user_id=$1", [meId]);
    if (db) {
      await expire();
      assert.equal((await state(seller)).faceCamera, "ready");
      assert.equal((await upload(seller)).status, 409);
      const fresh = (await (await act(seller, "p2p.face.camera", { step: "begin" })).json()).result;
      assert.ok(fresh);
      await new Promise(resolve => setTimeout(resolve, 1100));
      assert.equal((await act(seller, "p2p.face.camera", { step: "finish", attempt: fresh, result: "passed" })).status, 200);
    }
    assert.equal((await upload(seller, 1, true, false)).status, 400);
    assert.equal((await upload(seller, 0)).status, 400);
    assert.equal((await upload(seller, 2)).status, 400);
    assert.equal((await upload(seller, 1, false)).status, 400);
    assert.equal((await upload(seller)).status, 200);
    assert.equal((await upload(seller)).status, 409);
    assert.equal((await act(seller, "p2p.face.camera", { step: "reset" })).status, 409);
    assert.equal((await state(seller)).sellerReview.status, "pending");
    assert.equal((await state(other)).sellerApplications, undefined);
    assert.equal((await state(agent)).sellerApplications, undefined);
    const old = (await queue()).find(r => r.email === email);
    assert.deepEqual(old.documents, ["pdf","pdf"]);
    const item = path + "/" + old.id;
    for (const who of [agent, other, seller]) {
      assert.equal((await get(who, item + "/files/0")).status, 403);
      assert.equal((await post(who, item, approve)).status, 403);
    }
    assert.equal((await post(admin, item, approve)).status, 409);
    assert.equal((await post(admin, item, { action: "changes", reason: " " })).status, 400);
    assert.equal((await post(admin, item, { action: "changes", reason: "Missing month" })).status, 200);
    assert.equal((await state(seller)).sellerReview.reason, "Missing month");
    assert.equal((await get(admin, item + "/files/0")).status, 404);
    const count = seller === customer ? 3 : 1;
    assert.equal((await upload(seller, count)).status, 200);
    assert.equal((await post(admin, item, approve)).status, 409);
    const current = (await queue()).find(r => r.email === email);
    const url = path + "/" + current.id;
    if (db) {
      await expire();
      assert.equal((await act(seller, "p2p.face.camera", { step: "begin" })).status, 409);
      assert.equal((await fetch(api + url + "/files/0?access_token=" + encodeURIComponent(admin))).status, 401);
      const suspend = seller === customer ? "UPDATE users SET active=$2 WHERE id=$1" :
        "UPDATE resellers SET status=CASE WHEN $2 THEN 'active' ELSE 'pending' END WHERE id=(SELECT reseller_id FROM users WHERE id=$1)";
      await db.query(suspend, [meId, false]);
      assert.ok(!(await queue()).some(r => r.id === current.id));
      assert.equal((await get(admin, url + "/files/0")).status, 404);
      assert.equal((await post(admin, url, approve)).status, 409);
      await db.query(suspend, [meId, true]);
    }
    for (let i = 0; i <= count; i++) {
      const res = await get(admin, url + "/files/" + i);
      assert.equal(res.status, 200);
      assert.match(res.headers.get("cache-control"), /no-store/);
      assert.match(await res.text(), i === 0 ? /SAMPLE ID/ : /SAMPLE MONTH/);
    }
    if (db) {
      const logs = await db.query("SELECT text FROM activity_log WHERE entity_id=$1 AND sensitive AND text LIKE 'Seller review file %'", [meId]);
      assert.equal(logs.rowCount, count + 1);
      assert.doesNotMatch(JSON.stringify(logs.rows), /@|SAMPLE|private-example/);
    }
    assert.equal((await post(admin, url, { ...approve, statementChecked: false })).status, 409);
    if (seller === customer) {
      await act(seller, "p2p.payTo", { upi: "demo@bank", accountName: "Sample" });
      // No server listening yet. SMTP failure must not publish or lose the admin's decision.
      const failed = await post(admin, url, approve);
      assert.equal((await failed.json()).status, "email_pending");
      assert.equal((await state(seller)).sellerReview.status, "email_pending");
      assert.equal(notices.get(seller).length, 0);
      assert.equal((await get(admin, url + "/files/0")).status, 404);
      assert.equal(await visible(), false);
      assert.equal((await act(other, "p2p.order", { adId: id, qty: 1, paymentMethod: "UPI" })).status, 409);
      await new Promise((resolve, reject) => sink.once("error", reject).listen(Number(process.env.SMTP_PORT), "127.0.0.1", resolve));
    }
    const request = seller === customer ? { action: "retry" } : approve;
    const responses = await Promise.all([post(admin, url, request), post(admin, url, request)]);
    assert.deepEqual(responses.map(r => r.status).sort(), [200,409]);
    assert.equal((await responses.find(r => r.ok).json()).status, "approved");
    assert.equal((await get(admin, url + "/files/0")).status, 404);
    assert.equal((await state(seller)).sellerReview.status, "approved");
    const receipt = receipts.at(-1);
    assert.ok(receipt.recipient.includes(email));
    assert.match(receipt.body, /seller account is approved/);
    assert.match(receipt.body, /Content-Type: text\/html/i);
    assert.match(receipt.body, /Content-Type: text\/plain/i);
    assert.match(receipt.body.replace(/=\n/g, ""), /Verification complete/);
    const owner = (await (await get(seller, "/state")).json()).state.me;
    assert.equal(owner.verified, true);
    assert.ok(owner.sellerApprovedAt > 0);
    for (let i=0; !notices.get(seller).length && i<30; i++) await new Promise(r => setTimeout(r, 30));
    const [notice] = notices.get(seller);
    assert.equal(notice?.title, "Seller verification approved");
    assert.deepEqual(notice.data, { type: "p2p-verification", approvedAt: String(owner.sellerApprovedAt) });
    assert.doesNotMatch(JSON.stringify(notice), /@|SAMPLE|private-example|attachment/i);
    assert.doesNotMatch(receipt.body, /SAMPLE|private-example|attachment/i);
    if (seller === reseller) {
      assert.equal(await visible(), false);
      assert.equal((await state(seller)).ads.find(a => a.id === id).pendingReason, "payment");
      await act(seller, "p2p.payTo", { upi: "demo2@bank", accountName: "Sample" });
    }
    assert.equal(await visible(), true);
    assert.equal((await upload(seller)).status, 403);
    assert.equal((await act(seller, "p2p.ad.create", ad)).status, 200);
    if (seller === customer) {
      assert.equal((await act(admin, "customer.verify", { id: meId, verified: false })).status, 200);
      assert.equal(await visible(), false);
      assert.equal((await state(seller)).faceCamera, "ready");
    }
  }
  if (db) assert.equal((await db.query("SELECT 1 FROM p2p_review_documents")).rowCount, 0);
  assert.equal(receipts.length, 2);
  assert.equal(notices.get(customer).length, 1);
  assert.equal(notices.get(reseller).length, 1);
  assert.equal(notices.get(admin).length, 0);
});
