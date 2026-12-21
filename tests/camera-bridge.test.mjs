import assert from "node:assert/strict";
import { test } from "node:test";
import { cameraCard, cameraSourceMatches, cameraURL, readCameraMessage } from "../mobile/src/shared/faceCamera.ts";

const server = "http://127.0.0.1:4611";
const attempt = "left-8de37231-4b42-4379-8290-ce68bb678a1e";
const url = cameraURL(server, attempt);

test("Android origin-only and full WebView events both return the no-face result", () => {
  for (const source of [server, server + "/", server + "/p2p-camera/", url]) {
    const result = cameraSourceMatches(source, url) && readCameraMessage("seller-camera:" + attempt + ":no_face", attempt);
    assert.deepEqual(result, { result: "no_face" });
  }
});

test("unrelated origins, paths and stale or unbound messages are ignored", () => {
  for (const source of ["", server + "1", "http://localhost:4611", server + "/other/", url + "0"]) {
    assert.equal(cameraSourceMatches(source, url), false);
  }
  const message = "seller-camera:" + attempt + ":passed";
  assert.equal(readCameraMessage(message, "right-" + attempt.slice(5)), undefined);
  assert.equal(readCameraMessage("seller-camera:passed", attempt), undefined);
  assert.equal(readCameraMessage("seller-camera:" + attempt + ":unknown", attempt), undefined);
  assert.deepEqual(readCameraMessage(message, attempt), { result: "passed" });
});

test("the live camera check ends after a pass and keeps seller approval separate", () => {
  assert.equal(url, server + "/p2p-camera/#" + attempt);
  assert.equal(cameraCard("ready").title, "Live face check");
  for (const failure of ["no_face", "multiple", "motion"]) {
    assert.equal(cameraCard(failure).step, "begin");
    assert.equal(cameraCard(failure).action, "Try again");
  }
  const passed = cameraCard("passed");
  assert.equal(passed.title, "Face check passed");
  assert.equal(passed.step, "reset");
  assert.equal(passed.action, "Reset camera test");
  assert.match(passed.detail, /private until seller approval/);
  assert.doesNotMatch(JSON.stringify(passed), /document|upload|portrait/i);
});

test("release camera uses the configured API over HTTPS and rejects other origins", () => {
  const api = "https://api-test.pingpingme.now";
  const page = cameraURL(api, attempt, api);
  assert.equal(page, api + "/p2p-camera/#" + attempt);
  assert.ok(cameraSourceMatches(api, page));
  for (const other of [api + ".invalid", api + ":8080", api + "/redirect", "https://user@api-test.pingpingme.now", "http://api-test.pingpingme.now"]) {
    assert.equal(cameraURL(other, attempt, api), "");
  }
  assert.equal(cameraURL(api, attempt), "");
  assert.equal(cameraURL(api, "left-123", api), "");
});
