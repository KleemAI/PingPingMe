import assert from "node:assert/strict";
import { test } from "node:test";
import { lensOf, openCamera, releaseCamera } from "../backend/public/p2p-camera/lens.mjs";

function fixture() {
  const calls = [];
  const cameras = [{ kind: "videoinput", label: "Front Camera", deviceId: "a" },
    { kind: "videoinput", label: "Back Camera", deviceId: "b" }];
  let current;
  const devices = {
    enumerateDevices: async () => cameras,
    async getUserMedia({ audio, video }) {
      assert.equal(audio, false);
      assert.ok(!current || current.stopped);
      calls.push(video);
      const mode = video.facingMode?.exact || video.facingMode?.ideal;
      const target = cameras.find(c => mode ? lensOf(c) === mode : c.deviceId === video.deviceId.exact);
      if (!target) throw new Error("No camera");
      const track = { label: target.label, stopped: false, stop() { this.stopped = true; },
        getSettings: () => ({deviceId:target.deviceId, facingMode:lensOf(target)}) };
      current = track;
      return { getTracks: () => [track], getVideoTracks: () => [track] };
    },
  };
  return { devices, cameras, calls };
}

test("switch from front to back and back again, releasing the previous track", async () => {
  const {devices, calls} = fixture();
  const front = await openCamera(devices, "user");
  assert.equal(lensOf(front.getVideoTracks()[0]), "user");
  releaseCamera(front);
  const back = await openCamera(devices, "environment", {id:"a"});
  assert.equal(lensOf(back.getVideoTracks()[0]), "environment");
  releaseCamera(back);
  const next = await openCamera(devices, "user", {id:"b"});
  assert.equal(lensOf(next.getVideoTracks()[0]), "user");
  releaseCamera(next);
  assert.equal(calls.length, 3);
});

test("use the rear device ID if the browser rejects the requested facing mode", async () => {
  const {devices} = fixture();
  const get = devices.getUserMedia;
  devices.getUserMedia = async c => {
    if (c.video.facingMode) throw new Error("Unsupported mode");
    return get(c);
  };
  const camera = await openCamera(devices,"environment",{id:"a"});
  assert.equal(lensOf(camera.getVideoTracks()[0]),"environment");
  releaseCamera(camera);
});

test("a single front camera cannot masquerade as a back camera", async () => {
  const {devices,cameras} = fixture();
  cameras.pop();
  await assert.rejects(openCamera(devices, "environment", {id:"a"}));
  const only = await openCamera(devices, "user");
  assert.equal(lensOf(only.getVideoTracks()[0]),"user");
  releaseCamera(only);
});

test("a denied camera permission is respected without reopening another camera", async () => {
  const {devices} = fixture();
  let calls = 0;
  devices.getUserMedia = async () => { calls++; throw new DOMException("Permission denied", "NotAllowedError"); };
  await assert.rejects(openCamera(devices,"environment",{id:"a"}), {name:"NotAllowedError"});
  assert.equal(calls,1);
});
