import test from "node:test";
import assert from "node:assert/strict";
import { webSignal, usbConnectOptions } from "../mobile/src/shared/localCalls.ts";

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
