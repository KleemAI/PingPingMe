import test from "node:test";
import assert from "node:assert/strict";
import { createVideoControls } from "../mobile/src/shared/videoControls.ts";

test("video buttons hide after four idle seconds, toggle on tap and stay visible during menus", t => {
  t.mock.timers.enable({apis:["setTimeout"]});
  const controls = createVideoControls();
  const stop = controls.run(true);
  t.mock.timers.tick(3999);
  assert.equal(controls.snapshot(), true);
  t.mock.timers.tick(1);
  assert.equal(controls.snapshot(), false);
  controls.toggle();
  assert.equal(controls.snapshot(), true);
  controls.toggle();
  assert.equal(controls.snapshot(), false);
  controls.toggle();
  t.mock.timers.tick(3500);
  controls.reset();
  t.mock.timers.tick(3500);
  assert.equal(controls.snapshot(), true);
  stop();
  controls.run(false);
  controls.toggle();
  t.mock.timers.tick(10000);
  assert.equal(controls.snapshot(), true);
});
import { availableOutputs, defaultOutput } from "../mobile/src/shared/callOutputs.ts";

test("video starts on speaker, voice keeps headset and earpiece priority", () => {
  const devices = ["earpiece", "speaker", "headset", "bluetooth"];
  assert.equal(defaultOutput(devices, true), "speaker");
  assert.equal(defaultOutput(devices, false), "bluetooth");
  assert.equal(defaultOutput(devices.slice(0, 3), false), "headset");
  assert.equal(defaultOutput(devices.slice(0, 2), false), "earpiece");
  assert.equal(defaultOutput(["headset"], true), "headset");
  assert.equal(defaultOutput([], false), undefined);
});

test("the audio picker lists only currently available routes, once each", () => {
  const options = devices => availableOutputs(devices).map(option => option.id);
  assert.deepEqual(options(["speaker", "headset", "speaker", "unknown"]), ["speaker", "headset"]);
  assert.deepEqual(options(["bluetooth", "speaker"]), ["speaker", "bluetooth"]);
  assert.deepEqual(options(["speaker", "earpiece"]), ["speaker", "earpiece"]);
  assert.deepEqual(options([]), []);
});
import { localCallStart, remainingRingMs, shouldRingBack, syncRingClock } from "../mobile/src/shared/callTones.ts";

test("live call timer ignores a 2:42:00 clock difference on either device", t => {
  const answer = Date.UTC(2027, 0, 1);
  t.after(() => syncRingClock(new Date(answer).toUTCString(), answer));
  for (const skew of [9720000, -9720000, 0]) {
    const local = answer + skew;
    syncRingClock(new Date(answer).toUTCString(), local);
    assert.equal(local - localCallStart(answer, null), 0);
    assert.equal(local + 15000 - localCallStart(answer, local), 15000);
    assert.equal(localCallStart(undefined, local), local);
  }
});

test("mobile ringing follows server time even when the phone clock is hours off", t => {
  const start = Date.UTC(2026, 11, 31);
  const phone = start + 9727000;
  t.mock.timers.enable({ apis: ["Date"], now: phone });
  t.after(() => syncRingClock(new Date(start).toUTCString(), start));
  syncRingClock(new Date(start).toUTCString());
  syncRingClock(null);
  syncRingClock("invalid");
  const call = { createdAt: start, ringSeconds: 40 };
  assert.equal(remainingRingMs(call), 40000);
  t.mock.timers.tick(41000);
  assert.equal(remainingRingMs(call), 0);
  assert.equal(remainingRingMs({ ...call, ringStartedAt: start + 40000 }), 39000);
});

test("ringback stops on answer or remote join and stays silent after a dropped track", () => {
  assert.equal(shouldRingBack(true, true, "ringing", null, null), true);
  assert.equal(shouldRingBack(false, true, "ringing", null, null), false);
  assert.equal(shouldRingBack(true, false, "ringing", null, null), false);
  assert.equal(shouldRingBack(true, true, "ringing", 123, null), false);
  assert.equal(shouldRingBack(true, true, "ringing", null, 123), false);
  assert.equal(shouldRingBack(true, true, "ended", null, null), false);
});
import { webConnectOptions, webSignal, usbConnectOptions } from "../mobile/src/shared/localCalls.ts";

const local = "wss://127.0.0.1:7443";
const web = "http://127.0.0.1:3000";
test("only the local development site uses the loopback LiveKit listener", () => {
  assert.equal(webSignal(local, web, true), "ws://127.0.0.1:47881");
  assert.equal(webSignal(local, web, false), local);
  for (const origin of ["https://127.0.0.1:3000", "http://localhost.example:3000", "https://example.com"]) {
    assert.equal(webSignal(local, origin, true), local);
  }
  const remote = "wss://calls.example.com";
  assert.equal(webSignal(remote, web, true), remote);
  assert.equal(usbConnectOptions(remote, true), undefined);
});

test("USB uses local TCP without contacting external STUN servers", () => {
  assert.equal(usbConnectOptions(local, false), undefined);
  const options = usbConnectOptions(local, true);
  assert.equal(options.rtcConfig.tcpCandidatePolicy, "enabled");
  assert.deepEqual(options.rtcConfig.iceServers, []);
});

test("only local web calls exclude unreachable public ICE servers", () => {
  assert.deepEqual(webConnectOptions(local, web, true).rtcConfig.iceServers, []);
  assert.equal(webConnectOptions(local, web, false), undefined);
  assert.equal(webConnectOptions(local, "https://example.com", true), undefined);
  assert.equal(webConnectOptions("wss://calls.example.com", web, true), undefined);
});

test("incoming calls use the server ring window, including late group invitations", () => {
  const call = { createdAt: 1000 };
  assert.equal(remainingRingMs(call, 1000), 40000);
  assert.equal(remainingRingMs(call, 26000), 15000);
  assert.equal(remainingRingMs(call, 41000), 0);
  assert.equal(remainingRingMs({...call, ringStartedAt: 60000}, 62000), 38000);
  assert.equal(remainingRingMs({...call, ringSeconds: 90}, 0), 90000);
});
