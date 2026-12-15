// Run against a disposable local API and LiveKit server with the demo accounts.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { createHash, X509Certificate } from "node:crypto";
import { webSignal } from "../mobile/src/shared/localCalls.ts";
const { chromium } = createRequire(import.meta.url)("playwright");
const origin = process.env.API_URL;
assert.match(origin ?? "", /^https?:\/\/127\.0\.0\.1:\d+$/);
const mediaOrigin = process.env.LIVEKIT_TEST_URL;
assert.match(mediaOrigin ?? "", /^https?:\/\/127\.0\.0\.1:\d+$/);
assert.equal(new URL(origin).protocol, new URL(mediaOrigin).protocol);
const webOrigin = process.env.LOCAL_WEB_ORIGIN;
if (webOrigin) assert.equal(webOrigin, "http://127.0.0.1:3000");
const args = ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"];
if (!webOrigin && mediaOrigin.startsWith("https:")) {
  const cert = new X509Certificate(readFileSync(new URL("../backend/.local-https/localhost.crt", import.meta.url)));
  const pin = createHash("sha256").update(cert.publicKey.export({ type: "spki", format: "der" })).digest("base64");
  args.push("--ignore-certificate-errors-spki-list=" + pin);
}
const browser = await chromium.launch({
  executablePath: process.env.UI_CHROME,
  args,
});
try {
  const room = "review-" + Date.now();
  const clients = await Promise.all(["arjun", "nisha"].map(async user => {
    const page = await browser.newPage();
    const home = await page.goto(webOrigin ? webOrigin + "/login" : mediaOrigin);
    assert.ok(home?.ok());
    page.on("requestfailed", request => console.log(new URL(request.url()).pathname, request.failure()?.errorText));
    page.on("console", msg => {
      if (msg.type() === "error") console.log(msg.text().replace(/\?[^\s']+/g, "?…").slice(0,220));
    });
    page.on("websocket", ws => ws.on("socketerror", error => console.log(String(error).split("?")[0].slice(0,100))));
    await page.addScriptTag({ path: "node_modules/livekit-client/dist/livekit-client.umd.js" });
    const auth = await page.request.post(origin + "/api/v1/auth/login", {
      data: { email: user + "@company.in", password: "demo123" },
    });
    assert.ok(auth.ok());
    const join = await page.request.post(origin + "/api/v1/calls/test-token", {
      data: { room },
      headers: { Authorization: "Bearer " + (await auth.json()).accessToken },
    });
    assert.ok(join.ok());
    const ticket = await join.json();
    assert.equal(new URL(ticket.url).href, new URL(mediaOrigin.replace(/^http/, "ws")).href);
    if (webOrigin) ticket.url = webSignal(ticket.url, webOrigin, true);
    await page.evaluate(async ({ url, token }) => {
      const { Room, RoomEvent } = window.LivekitClient;
      const session = new Room();
      window.tracks = {};
      session.on(RoomEvent.TrackSubscribed, track => { window.tracks[track.kind] = track; });
      await session.connect(url, token, { websocketTimeout: 30000, peerConnectionTimeout: 45000 });
      await session.localParticipant.enableCameraAndMicrophone();
    }, ticket);
    return page;
  }));
  await Promise.all(clients.map(async page => {
    await page.waitForFunction(async () => {
      for (const kind of ["audio", "video"]) {
        const receiver = window.tracks[kind]?.receiver;
        if (!receiver) return false;
        const stats = await receiver.getStats();
        if (![...stats.values()].some(s => s.type === "inbound-rtp" && s.bytesReceived > 0 &&
            (kind === "audio" ? s.packetsReceived > 0 : s.framesDecoded > 0))) return false;
      }
      return true;
    }, undefined, { timeout: 60000 });
  }));
  console.log("Both clients received simulated audio and decoded video.");
} finally {
  await browser.close();
}
