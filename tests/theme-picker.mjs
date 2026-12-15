import { createRequire } from "node:module";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)("playwright");
const browser = await chromium.launch({ executablePath: process.env.UI_CHROME });
const baseURL = process.env.BASE_URL || "http://127.0.0.1:3000";
assert.match(baseURL, /^http:\/\/127\.0\.0\.1:\d+$/);
try {
  for (const width of [390, 1440]) {
    const page = await browser.newPage({baseURL, viewport: { width, height: 850 }, colorScheme: "light"});
    await page.goto("/login", {timeout: 90000});
    const group = page.getByRole("group", {name:"Theme"});
    const button = name => group.getByRole("button", {name, exact:true});
    await button("Dark").click();
    const check = dark => page.waitForFunction(value => document.documentElement.classList.contains("dark") === value, dark);
    await check(true);
    await page.reload();
    await check(true);
    await page.locator('button[aria-pressed="true"]').filter({hasText:"Dark"}).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await button("Light").click();
    await check(false);
    await button("System").click();
    await page.emulateMedia({ colorScheme: "dark" });
    await check(true);
    console.log("Login theme selection and persistence passed", width);
    await page.close();
  }
} finally {
  await browser.close();
}
