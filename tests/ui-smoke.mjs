// Run only with scripts/demo-check.mjs against its isolated JSON demo store.
import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)("playwright");
const baseURL = process.env.BASE_URL;
assert.match(baseURL ?? "", /^http:\/\/127\.0\.0\.1:\d+$/);
const browser = await chromium.launch(process.env.UI_CHROME ? { executablePath: process.env.UI_CHROME } : {});
try {
  await mkdir(".next/review", { recursive: true });
  for (const width of [390, 1440]) {
    const page = await browser.newPage({ baseURL, viewport: { width, height: 850 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(45000);
    page.on("pageerror", error => console.error(error.message));
    const auth = await page.request.post("/api/auth/login", { data: { email: "nisha@company.in", password: "demo123" } });
    assert.equal(auth.status(), 200);
    await page.goto("/inbox/customer");
    const create = page.getByRole("button", { name: "New chat", exact: true });
    const filters = page.getByRole("button", {name:"Filter chats",exact:true});
    await filters.waitFor();
    assert.equal(await create.count(),1);
    for (const mode of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme: mode });
      await page.waitForFunction(expected => document.documentElement.classList.contains("dark") === expected, mode === "dark");
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.screenshot({ path: ".next/review/inbox-" + width + "-" + mode + ".png" });
    }
    await filters.click();
    await page.getByRole("dialog",{name:"Filter chats"}).waitFor();
    await page.keyboard.press("Escape");
    await create.click();
    await page.getByRole("dialog", {name:"Select contact"}).waitFor();
    await page.getByRole("button", {name:"New contact",exact:true}).waitFor();
    await page.getByRole("button", {name:"New event",exact:true}).waitFor();
    await page.getByRole("button", { name: "New group", exact: true }).waitFor();
    await page.getByRole("button", { name: "New community", exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await page.goto("/inbox/customer");
    await filters.waitFor();
    await page.locator("section ul li button").first().click();
    await page.locator("textarea").first().waitFor();
    await page.getByRole("button", { name: "Record a voice note" }).waitFor();
    await page.locator("textarea").first().fill("Draft for preview");
    await page.getByRole("button", { name: "Send", exact: true }).waitFor();
    await page.locator("textarea").first().fill("");
    await page.screenshot({ path: ".next/review/thread-" + width + ".png" });
    await page.goto("/calls");
    await page.getByRole("heading", { name: "Calls" }).waitFor();
    async function checkModule(path, name, heading) {
      await page.goto(path);
      await page.getByRole("heading", { name: heading }).first().waitFor();
      const overflow = await page.evaluate(() => {
        const main = document.querySelector("main");
        return Math.max(document.documentElement.scrollWidth - innerWidth, main ? main.scrollWidth - main.clientWidth : 0);
      });
      assert.ok(overflow <= 1, name + " at " + width + "px overflows by " + overflow + "px");
      await page.screenshot({ path: ".next/review/" + name + "-" + width + ".png" });
    }
    await page.emulateMedia({ colorScheme: width === 390 ? "dark" : "light" });
    await checkModule("/", "work", /^Work$/);
    await checkModule("/orders", "orders", /^Orders/);
    await checkModule("/requests", "requests", /^Requests$/);
    await checkModule("/catalog", "catalog", /^Catalog$/);
    await checkModule("/resellers", "resellers", /^Resellers$/);
    await checkModule("/mediation", "mediation", /^Mediation/);
    await checkModule("/customers", "customers", /^Customers$/);
    await checkModule("/settings", "settings", /^Team & settings$/);
    await page.getByRole("button", { name: "Channels", exact: true }).click();
    await page.getByRole("heading", { name: "Channel connections" }).waitFor();
    await checkModule("/office", "office", /^Office$/);
    const reseller = await page.request.post("/api/auth/login", { data: { email: "kiran@techhub.in", password: "demo123" } });
    assert.equal(reseller.status(), 200);
    await checkModule("/portal", "portal", /^Hello,/);
    await checkModule("/portal/orders", "portal-orders", /^Orders$/);
    await page.close();
  }
} finally {
  await browser.close();
}
