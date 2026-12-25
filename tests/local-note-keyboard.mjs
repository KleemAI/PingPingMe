// Run with Playwright and Chrome, as in local-mobile-smoke.mjs. No API or account required.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { noteEditorHtml } from "../mobile/src/lib/noteEditorHtml.ts";

const { chromium } = createRequire(import.meta.url)("playwright");
const browser = await chromium.launch({ executablePath: process.env.UI_CHROME });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 740 }, hasTouch: true, isMobile: true });
  const theme = { bg: "#fff", text: "#111", muted: "#777", accent: "#00f", accentSoft: "#eef", accentStrong: "#00c", border: "#ccc", card2: "#eee" };
  await page.evaluate(() => {
    window.messages = [];
    window.ReactNativeWebView = { postMessage: data => window.messages.push(JSON.parse(data).type) };
  });
  await page.setContent(noteEditorHtml(theme, {
    editable: true, html: "abcd", fileBase: "", placeholder: "", formatOnly: true, nativeToolbar: true,
  }));
  const editor = page.getByRole("textbox", { name: "Note text" });
  const toggle = name => page.getByRole("button", { name: name + " keyboard" });
  const arrow = () => page.locator(".kb-arrow").evaluate(el => getComputedStyle(el).transform);
  const focused = () => editor.evaluate(el => document.activeElement === el);
  const nativeKeyboard = visible => page.evaluate(visible => window.cmd({ type: "keyboard", visible }), visible);

  const up = await arrow();
  await toggle("Show").tap();
  assert.equal(await focused(), true);
  assert.notEqual(await arrow(), up);
  await editor.evaluate(el => window.getSelection().collapse(el.firstChild, 2));
  await toggle("Hide").tap();
  assert.equal(await focused(), false);
  assert.equal(await arrow(), up);
  assert.ok(await page.evaluate(() => window.messages.includes("dismissKeyboard")));
  await toggle("Show").tap();
  await page.keyboard.insertText("X");
  assert.equal(await editor.innerText(), "abXcd");

  // Android Back can dismiss the keyboard without blurring the body.
  await nativeKeyboard(false);
  assert.equal(await focused(), true);
  await toggle("Show").tap();
  await page.keyboard.insertText("Y");
  assert.equal(await editor.innerText(), "abXYcd");
  await toggle("Hide").tap();

  // A native title input can open the keyboard without focusing the body.
  await nativeKeyboard(true);
  assert.equal(await toggle("Hide").isVisible(), true);
  await nativeKeyboard(false);
  assert.equal(await toggle("Show").isVisible(), true);
  await editor.tap();
  assert.equal(await toggle("Hide").isVisible(), true);
  console.log("Notes keyboard toggle, cursor restoration and native visibility passed.");
} finally {
  await browser.close();
}
