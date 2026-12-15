// Run against a disposable local API and LiveKit server with the demo accounts.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { createHash, X509Certificate } from "node:crypto";
import { callAudioPublishing, webConnectOptions, webSignal } from "../mobile/src/shared/localCalls.ts";
const { chromium } = createRequire(import.meta.url)("playwright");
const origin = process.env.API_URL;
assert.match(origin ?? "", /^https?:\/\/127\.0\.0\.1:\d+$/);
const mediaOrigin = process.env.LIVEKIT_TEST_URL;
assert.match(mediaOrigin ?? "", /^https?:\/\/127\.0\.0\.1:\d+$/);
assert.equal(new URL(origin).protocol, new URL(mediaOrigin).protocol);
const webOrigin = process.env.LOCAL_WEB_ORIGIN;
if (webOrigin) assert.equal(webOrigin, "http://127.0.0.1:3000");
const transitions = process.argv.includes("--transitions");
const voice = transitions || process.argv.includes("--voice");
if (transitions) assert.ok(webOrigin, "Use the local web origin for the encryption worker");
const args = ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"];
if (!webOrigin && mediaOrigin.startsWith("https:")) {
  const cert = new X509Certificate(readFileSync(new URL("../backend/.local-https/localhost.crt", import.meta.url)));
  const pin = createHash("sha256").update(cert.publicKey.export({ type: "spki", format: "der" })).digest("base64");
  args.push("--ignore-certificate-errors-spki-list=" + pin);
}
if (transitions) args.push("--autoplay-policy=no-user-gesture-required");
const browser = await chromium.launch({
  executablePath: process.env.UI_CHROME,
  args,
});
try {
  const room = "review-" + Date.now();
  const clients = await Promise.all(["rahul", "nisha"].map(async user => {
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
      data: { email: user==="rahul" ? "rahul@example.in" : user + "@company.in", password: "demo123" },
    });
    assert.ok(auth.ok());
    const join = await page.request.post(origin + "/api/v1/calls/test-token", {
      data: { room },
      headers: { Authorization: "Bearer " + (await auth.json()).accessToken },
    });
    assert.ok(join.ok());
    const ticket = await join.json();
    assert.equal(new URL(ticket.url).href, new URL(mediaOrigin.replace(/^http/, "ws")).href);
    ticket.voice = voice;
    ticket.transitions = transitions;
    ticket.dtx = process.argv.includes("--baseline") ? true : callAudioPublishing.dtx;
    ticket.options = webOrigin ? webConnectOptions(ticket.url, webOrigin, true) : undefined;
    if (webOrigin) ticket.url = webSignal(ticket.url, webOrigin, true);
    await page.evaluate(async ({ url, token, voice, options, transitions, dtx }) => {
      const { Room, RoomEvent } = window.LivekitClient;
      const provider = transitions && new window.LivekitClient.ExternalE2EEKeyProvider();
      const session = new Room(transitions ? {
        encryption: { keyProvider: provider, worker: new Worker("/call-worker.js") },
        publishDefaults: { dtx },
      } : {});
      if (provider) {
        await provider.setKey("simulated-media-only");
        await session.setE2EEEnabled(true);
      }
      window.tracks = {}; window.voice = voice;
      session.on(RoomEvent.TrackSubscribed, track => {
        window.tracks[track.kind] = track;
        if (transitions && track.kind === "audio") {
          const el = track.attach();
          document.body.append(el);
          void el.play();
        }
      });
      await session.connect(url, token, options ?? { websocketTimeout: 30000, peerConnectionTimeout: 45000 });
      if (transitions) {
        const ctx = new AudioContext();
        await ctx.resume();
        const output = ctx.createMediaStreamDestination();
        const oscillator = ctx.createOscillator();
        oscillator.frequency.value = 190;
        const gain = ctx.createGain();
        gain.gain.value = 0.15;
        oscillator.connect(gain).connect(output);
        oscillator.start();
        window.tone = on => gain.gain.setTargetAtTime(on ? 0.15 : 0, ctx.currentTime, 0.004);
        await session.localParticipant.publishTrack(output.stream.getAudioTracks()[0], {
          source: window.LivekitClient.Track.Source.Microphone, dtx,
        });
      } else if (voice) await session.localParticipant.setMicrophoneEnabled(true);
      else await session.localParticipant.enableCameraAndMicrophone();
    }, ticket);
    return page;
  }));
  await Promise.all(clients.map(async page => {
    await page.waitForFunction(async () => {
      for (const kind of (window.voice ? ["audio"] : ["audio","video"])) {
        const receiver = window.tracks[kind]?.receiver;
        if (!receiver) return false;
        const stats = await receiver.getStats();
        if (![...stats.values()].some(s => s.type === "inbound-rtp" && s.bytesReceived > 0 &&
            (kind === "audio" ? s.packetsReceived > 0 && s.totalAudioEnergy > 0 : s.framesDecoded > 0))) return false;
      }
      return true;
    }, undefined, { timeout: 60000 });
  }));
  if (transitions) {
    const sample = async () => Promise.all(clients.map(page => page.evaluate(async () => {
      const stats = await window.tracks.audio.receiver.getStats();
      const r = [...stats.values()].find(s=>s.type==="inbound-rtp" && s.kind==="audio");
      return [r.timestamp, r.packetsReceived, r.totalAudioEnergy, r.concealedSamples];
    })));
    const toggle = on => Promise.all(clients.map(p=>p.evaluate(v=>window.tone(v),on)));
    const pause = ms => new Promise(resolve=>setTimeout(resolve,ms));
    for (let cycle=0;cycle<2;cycle++) {
      await toggle(false);
      await pause(1500);
      const quiet = await sample();
      await pause(1800);
      const before = await sample();
      await toggle(true);
      await pause(1900);
      const after = await sample();
      for (const [i, q] of quiet.entries()) {
        const b=before[i], a=after[i];
        const pps = (b[1]-q[1])*1000/(b[0]-q[0]);
        console.log({cycle,i, silentPacketsPerSecond:Math.round(pps), quietEnergy:b[2]-q[2], resumedEnergy:a[2]-b[2], concealedSamples:a[3]-q[3]});
        if(!process.argv.includes("--baseline")) assert.ok(pps>30, "Audio packets stopped during silence");
        assert.ok(b[2]-q[2]<0.0001 && a[2]-b[2]>0.0001, "Expected silence then resumed sound");
      }
    }
  }
  console.log(voice ? "Both clients received non-silent synthetic voice." : "Both clients received simulated audio and decoded video.");
} finally {
  await browser.close();
}
