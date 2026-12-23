import { challenge, observe } from "./motion.mjs";
import { lensOf, openCamera, releaseCamera } from "./lens.mjs";

const video = document.querySelector("video");
const hint = document.querySelector("#hint");
const status = document.querySelector("#status");
const progress = document.querySelector("progress");
const attempt = location.hash.slice(1);
const switchButton = document.querySelector("#switch");
const lens = document.querySelector("#lens");
const deadline = performance.now() + 68000;
let facing = "user";
let stream, model, animation, limit, countdown, closed = false;

function release() {
  clearTimeout(limit);
  clearInterval(countdown);
  cancelAnimationFrame(animation);
  releaseCamera(stream);
  stream = null;
  video.srcObject = null;
  progress.value = 0;
  switchButton.disabled = true;
}

function stop() {
  closed = true;
  release();
  try { model?.close(); } catch { /* Cleanup must not block result delivery. */ }
  model = null;
}

function finish(value) {
  if (closed) return;
  hint.textContent = "Returning to My Products…";
  status.textContent = "";
  stop();
  const msg = "seller-camera:" + attempt + ":" + value;
  // This page normally unmounts immediately. If the host is unreachable,
  // make it clear that nothing has been confirmed.
  setTimeout(() => {
    hint.textContent = "Result not confirmed";
    status.textContent = "Close this check and try again.";
  }, 2500);
  if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(msg);
  else if (window.parent !== window) window.parent.postMessage(msg, new URL(document.referrer).origin);
}

async function attach(camera, desired) {
  if (closed) { releaseCamera(camera); return; }
  stream = camera;
  const track = camera.getVideoTracks()[0];
  track.onended = () => finish("unavailable");
  facing = lensOf(track) || desired;
  lens.textContent = facing === "user" ? "Front camera" : "Back camera";
  video.classList.toggle("front", facing === "user");
  video.srcObject = camera;
  await video.play();
}

async function switchCamera() {
  if (closed || !stream || switchButton.disabled) return;
  const previous = { id: stream.getVideoTracks()[0].getSettings?.().deviceId };
  const desired = facing === "user" ? "environment" : "user";
  const original = facing;
  release();
  hint.textContent = "Switching camera…";
  status.textContent = "The check will restart";
  limit = setTimeout(() => finish("unavailable"), Math.min(15000, deadline - performance.now()));
  try {
    await attach(await openCamera(navigator.mediaDevices, desired, previous), desired);
    if (!closed) trackFace();
  } catch (error) {
    if (closed) return;
    if (error.name === "NotAllowedError") return finish("denied");
    releaseCamera(stream);
    // Restore the working camera if a computer or phone lacks the other lens.
    try {
      await attach(await openCamera(navigator.mediaDevices, original), original);
      if (!closed) trackFace("Other camera unavailable");
    } catch { finish("unavailable"); }
  }
}
switchButton.addEventListener("click", switchCamera);

async function start() {
  if (!navigator.mediaDevices?.getUserMedia) return finish("unsupported");
  try {
    await attach(await openCamera(navigator.mediaDevices, "user"), "user");
  } catch (error) {
    return finish(error.name === "NotAllowedError" ? "denied" : "unavailable");
  }
  if (closed) return;
  hint.textContent = "Preparing face detection…";
  try {
    const { FaceLandmarker, FilesetResolver } = await import("./vendor/vision_bundle.mjs");
    const vision = await FilesetResolver.forVisionTasks("./vendor/wasm");
    const detector = await FaceLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: "./vendor/face_landmarker.task", delegate: "CPU" },
      runningMode: "IMAGE", numFaces: 2, outputFaceBlendshapes: true,
      minFaceDetectionConfidence: .8, minFacePresenceConfidence: .8,
    });
    if (closed) { detector.close(); return; }
    model = detector;
  } catch {
    return finish("model");
  }
  trackFace();
}

function trackFace(note = "") {
  // Each lens starts at step zero. The overall attempt still expires.
  const tracker = challenge(attempt.split("-")[0]);
  clearTimeout(limit);
  switchButton.disabled = false;
  hint.textContent = "Look straight ahead with eyes open";
  const end = Math.min(performance.now() + 25000, deadline);
  limit = setTimeout(() => finish(tracker.failure()), 25000);
  const tick = () => { status.textContent = (note || "On this device") + " · " + Math.max(0, Math.ceil((end - performance.now()) / 1000)) + "s remaining"; };
  tick();
  countdown = setInterval(tick, 500);
  let previous = -1, last = -100;
  function frame(now) {
    if (closed) return;
    if (now >= end) return finish(tracker.failure());
    if (video.readyState >= 2 && video.currentTime !== previous && now - last >= 55) {
      previous = video.currentTime;
      last = now;
      try {
        const state = tracker.update(observe(model.detect(video)), now);
        if (hint.textContent !== state.hint) hint.textContent = state.hint;
        progress.value = state.step;
        if (state.failed) return finish(tracker.failure());
        if (state.done) return finish("passed");
      } catch { return finish("model"); }
    }
    animation = requestAnimationFrame(frame);
  }
  animation = requestAnimationFrame(frame);
}

window.addEventListener("pagehide", stop, { once: true });
document.addEventListener("visibilitychange", () => { if (document.hidden && stream) finish("cancel"); });
if ((window.ReactNativeWebView || (window.parent !== window && document.referrer)) && /^(left|right)-[a-f0-9-]{36}$/.test(attempt)) {
  limit = setTimeout(() => finish("unavailable"), 40000);
  void start();
} else {
  hint.textContent = "Start a check from My Products.";
}
