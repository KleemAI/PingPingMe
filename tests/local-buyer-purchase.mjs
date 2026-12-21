// Run against a fresh, disposable demo API. Export mobile web with EXPO_PUBLIC_API_URL set to
// that same origin. Allow http://127.0.0.1:3466 for CORS. Requires Playwright and Chrome.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import { createRequire } from "node:module";

const api = process.env.API_URL;
assert.match(api ?? "", /^http:\/\/127\.0\.0\.1:\d+$/);
assert.equal(process.env.P2P_PURCHASE_TEST, "true");
const { chromium } = createRequire(import.meta.url)("playwright-core");
const root = resolve(process.env.EXPO_WEB_DIST || "mobile/dist");
const origin = "http://127.0.0.1:3466";
const types = { ".js": "text/javascript", ".html": "text/html", ".ttf": "font/ttf", ".png": "image/png", ".css": "text/css" };
const server = createServer((req, res) => {
  const uri = new URL(req.url, origin);
  let path = resolve(root, "." + decodeURIComponent(uri.pathname));
  if (!path.startsWith(root + sep) || !statSync(path, { throwIfNoEntry: false })?.isFile()) path = resolve(root, "index.html");
  res.setHeader("Content-Type", types[extname(path)] || "application/octet-stream");
  res.end(readFileSync(path));
});

async function send(token, path, body) {
  const r = await fetch(api + "/api/v1" + path, {
    method: body ? "POST" : "GET", redirect: "error",
    headers: { ...(token && { Authorization: "Bearer " + token }), ...(body instanceof FormData ? {} : { "content-type": "application/json" }) },
    body: body instanceof FormData ? body : JSON.stringify(body),
  });
  const data = await r.json();
  assert.ok(r.ok, path + " " + r.status + " " + data.error);
  return data;
}

const seller = (await send(null, "/auth/login", { email: "kiran@techhub.in", password: "demo123" })).accessToken;
const market = await send(seller, "/p2p");
assert.ok(market.merchants.find(m => m.id === market.meId)?.verified);
const stamp = Date.now(), email = "buyer-" + stamp + "@example.invalid";
const buyer = (await send(null, "/auth/login", { email: "rahul@example.in", password: "demo123" })).accessToken;
assert.ok(buyer);
const act = (type, payload) => send(seller, "/actions", { type, payload });
await act("p2p.payTo", { upi: "qa@sample", accountName: "TechHub Traders" });
const form = new FormData(), data = Buffer.from("Digital product " + stamp + "\n");
const name = "Study Notes.txt", product = "QA Guide " + stamp;
form.append("file", new Blob([data], { type: "text/plain" }), name);
const file = (await send(seller, "/files", form)).id;
await act("p2p.ad.create", {
  side: "sell", product, price: 99, totalQty: 1, minAmount: 99, maxAmount: 99, payments: ["UPI"],
  payWindowMin: 15, askEmail: true, delivery: "auto", deliveryFile: file,
});

const browser = await chromium.launch({ executablePath: process.env.UI_CHROME, chromiumSandbox: true });
const errors = [], queryTokens = [];
async function capture(page, step) {
  if (!process.env.QA_SCREENSHOTS) return;
  mkdirSync(process.env.QA_SCREENSHOTS, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: resolve(process.env.QA_SCREENSHOTS, step + ".png"), animations: "disabled" });
}
const click = (page, label) => page.getByText(label, { exact: true }).last().click();
async function screen(token, route) {
  const ctx = await browser.newContext({
    viewport: { width: 414, height: 880 }, acceptDownloads: true,
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "bm_server", value: api }, { name: "bm_token", value: token }] }] },
  });
  await ctx.route("**/*", r => [api, origin].includes(new URL(r.request().url()).origin) ? r.continue() : r.abort());
  ctx.on("request", r => { if (new URL(r.url()).searchParams.has("access_token")) queryTokens.push(new URL(r.url()).pathname); });
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  page.on("pageerror", e => errors.push(e.message));
  await page.goto(origin + route);
  return page;
}

async function checkDownload(page, label, expectedName, expectedBytes) {
  const [download] = await Promise.all([page.waitForEvent("download"), click(page, label)]);
  assert.equal(download.suggestedFilename(), expectedName);
  assert.deepEqual(readFileSync(await download.path()), expectedBytes);
  assert.equal(page.context().pages().length, 1);
}

try {
  await new Promise((done, fail) => server.once("error", fail).listen(3466, "127.0.0.1", done));
  const b = await screen(buyer, "/p2p");
  await b.getByPlaceholder("Search products or sellers").fill(product);
  await click(b, product);
  await b.getByPlaceholder("you@example.com").fill(email);
  await capture(b, "01-checkout");
  await click(b, "Create order");
  await b.waitForURL(/p2p\/order\//);
  const label = "Download " + name, item = b.getByText(label, { exact: true });
  assert.equal(await item.count(), 0);
  const proof = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  const [chooser] = await Promise.all([b.waitForEvent("filechooser"), click(b, "Attach payment screenshot (optional)")]);
  await chooser.setFiles({ name: "sample.png", mimeType: "image/png", buffer: proof });
  await b.getByText("Proof: sample.png", { exact: true }).waitFor();
  await capture(b, "02-proof");
  await click(b, "I have paid — notify seller");
  await click(b, "Yes, I paid");
  await b.getByText(/Payment sent — waiting for the seller/).first().waitFor();
  assert.equal(await item.count(), 0);
  console.log("Buyer submitted proof and is waiting for release.");

  const s = await screen(seller, "/p2p/orders");
  await click(s, "Sell · " + product + " × 1");
  await checkDownload(s, "View proof: sample.png", "sample.png", proof);
  await s.getByText("Release 1 unit", {exact:true}).scrollIntoViewIfNeeded();
  await capture(s, "03-seller");
  await click(s, "Release 1 unit");
  await click(s, "Release");
  await item.waitFor({ timeout: 16000 });
  console.log("Seller opened the exact proof and released the product.");

  await b.route("**/api/v1/files/" + file + "*", r => r.fulfill({ status: 503, body: "temporary error" }), { times: 1 });
  await click(b, label);
  await b.getByText(/Couldn't save the file/).first().waitFor();
  await checkDownload(b, label, name, data);
  await click(b, "Good");
  await b.getByText(/Rating given/).waitFor();
  await b.goto(origin + "/p2p/orders");
  await click(b, /^Completed/);
  await click(b, "Buy · " + product + " × 1");
  await checkDownload(b, label, name, data);
  await capture(b, "04-download");
  assert.deepEqual(queryTokens, []);
  assert.deepEqual(errors, []);
  console.log("PASS retry, rating, completed orders, repeat download, original name and bytes, no token in URLs.");
} finally {
  await browser.close();
  server.close();
}
