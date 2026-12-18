// An idle worker has no key, media or room. Once claimed, it belongs to just
// one call and is terminated by that room's cleanup.
let idle: Worker | undefined;
let expiry: ReturnType<typeof setTimeout> | undefined;

export function warmCallWorker() {
  if (idle || typeof Worker === "undefined") return;
  try {
    const worker = new Worker("/call-worker.js");
    idle = worker;
    const discard = () => {
      if (idle !== worker) return;
      idle = undefined;
      worker.terminate();
      clearTimeout(expiry);
    };
    worker.addEventListener("error", discard, { once: true });
    expiry = setTimeout(discard, 45000);
  } catch { /* Try again when the room opens. */ }
}

export function takeCallWorker() {
  const worker = idle;
  idle = undefined;
  clearTimeout(expiry);
  return worker ?? new Worker("/call-worker.js");
}
