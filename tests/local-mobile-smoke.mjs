// Use only with an isolated demo API serving an Expo web export at its root.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
const baseURL = process.env.API_URL;
assert.match(baseURL ?? "", /^http:\/\/127\.0\.0\.1:\d+$/);
const out = "mobile/dist/review";
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.UI_CHROME });
const page = await browser.newPage({ baseURL, viewport: { width: 390, height: 850 }, reducedMotion: "reduce" });
const errors = [];
page.on("framenavigated", frame => console.log("path", new URL(frame.url()).pathname));
page.on("requestfailed", request => console.log("failed", new URL(request.url()).pathname));
page.on("pageerror", e => errors.push(e.message));
page.setDefaultTimeout(30000);
const label = text => page.getByText(text, { exact: true }).last();
const capture = async name => {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(500);
  await page.screenshot({ path: out + "/" + name + ".png" });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  console.log("Checked", name);
};
try {
  await page.goto("/");
  await label("Nisha · Admin").click();
  await label("Work").waitFor();
  await capture("inbox");
  await label("Work").click();
  await label("Mediation").waitFor();
  await label("Customers").waitFor();
  await capture("work");

  await page.waitForTimeout(900);
  console.log("Work path", page.url());
  await page.getByRole("button", { name: /Orders/ }).first().click();
  await page.waitForURL(/orders/);
  await page.getByPlaceholder("Search order, customer, item").waitFor();
  await page.emulateMedia({ colorScheme: "dark" });
  await capture("orders");
  await label("Chats").click();
  await label("New folder").waitFor();
  await capture("chats-dark");
  await label("Work").click();
  await page.getByRole("button", { name: /Requests/ }).first().click();
  await page.waitForURL(/requests/);
  await capture("requests");
  assert.match(page.url(), /requests/);
  assert.deepEqual(errors, []);
} catch (error) {
  await page.screenshot({ path: out + "/failure.png" });
  console.error(page.url(), errors.slice(0, 3));
  throw error;
} finally {
  await browser.close();
}
