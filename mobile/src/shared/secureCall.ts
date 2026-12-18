import { decryptMessage, encryptMessage, newDevice, publicKeyOf, warmSharedKey, type MyDevice, type DeviceKey, type E2EEnvelope } from "../lib/e2eCore";

type Reply = { seed: boolean; waiting: DeviceKey[]; packet?: E2EEnvelope };
type Request = (path: string, init: RequestInit) => Promise<Response>;

async function exchange(callId: string, request: Request, envelope?: E2EEnvelope): Promise<Reply> {
  const r = await request("/calls/" + encodeURIComponent(callId) + "/keys", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ envelope }),
  });
  if (!r.ok) throw Error("Call keys unavailable");
  return r.json();
}

// During a cold room mount, handle an immediate answer before the room has
// subscribed to call events. Only sealed packets cross the render boundary.
export function prepareCallKeys(callId: string, device: Promise<MyDevice | null>, request: Request, creator = false) {
  let cancelled = false;
  let claimed = false;
  let again = false;
  let running = false;
  let seeded: { ciphertext: string; publicKey: string } | undefined;
  async function load() {
    running = true;
    try {
      const me = await device;
      if (!me || cancelled) return;
      let reply: Reply;
      do {
        again = false;
        const lookup = exchange(callId, request);
        if (creator && !seeded) warmSharedKey(me, [{ id: me.id, key: me.publicKey }]);
        reply = await lookup;
        if (cancelled) return;
        if (reply.seed) {
          const pair = newDevice();
          const text = callId + ":" + pair.secretKey;
          const packet = encryptMessage({ text, files: [] }, me, reply.waiting);
          seeded = { ciphertext: packet.ct, publicKey: pair.publicKey };
          reply = await exchange(callId, request, packet);
        }
        if (!cancelled && reply.packet && reply.waiting.length) {
          const text = decryptMessage(reply.packet, me)?.text;
          if (!text?.startsWith(callId + ":")) return;
          reply = await exchange(callId, request, encryptMessage({ text, files: [] }, me, reply.waiting));
        }
      } while (!cancelled && again);
      if (!cancelled && reply.packet) {
        const publicKey = seeded && reply.packet.ct === seeded.ciphertext ? seeded.publicKey : undefined;
        return { callId, deviceId: me.id, reply, publicKey };
      }
    } catch { /* The room retries with a fresh request. */ }
    finally { running = false; }
  }
  let pending = load();
  return {
    refresh() {
      if (cancelled || claimed) return;
      if (running) again = true;
      else pending = load();
    },
    cancel() { cancelled = true; },
    take() {
      if (cancelled || claimed) return;
      claimed = true;
      return pending;
    },
  };
}

// The authenticated API carries a sealed secret only to devices currently in this call.
// Everyone who has it can admit late joiners, even after the creator leaves.
export function secureCall(callId: string, device: Promise<MyDevice | null>, request: Request,
  ready: (key: string, verification: string) => Promise<void>, failed: () => void,
  initial?: ReturnType<typeof prepareCallKeys>) {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wakePending = false;
  let secret = "";
  let failures = 0;
  const started = Date.now();
  const deadline = started + 25000;
  const send = (envelope?: E2EEnvelope) => exchange(callId, request, envelope);
  async function sync() {
    try {
      const me = await device;
      if (!me) throw Error("Device key unavailable");
      if (stopped) return;
      const prepared = await initial?.take();
      initial = undefined;
      if (stopped) return;
      let reply = prepared?.callId === callId && prepared.deviceId === me.id ? prepared.reply : await send();
      if (reply.seed && !stopped && !secret) {
        const value = newDevice().secretKey;
        reply = await send(encryptMessage({ text: callId + ":" + value, files: [] }, me, reply.waiting));
      }
      if (stopped) return;
      if (!secret && reply.packet) {
        const text = decryptMessage(reply.packet, me)?.text ?? "";
        if (!text.startsWith(callId + ":")) throw Error("Incorrect call");
        const value = text.slice(callId.length + 1);
        // The originator already computed this when generating the very same
        // sealed packet. Other devices still derive it from the decrypted key.
        const publicKey = prepared?.reply === reply ? prepared.publicKey : undefined;
        const code = (publicKey ?? publicKeyOf(value)).slice(0, 12).match(/.{4}/g)!.join(" ");
        // Deliver sealed keys to accepted devices while our media provider initializes.
        const targets = reply.waiting;
        secret = value;
        // A slow local media worker should not delay the other device's handshake.
        // The room still gates publishing on successful key installation.
        void ready(value, code).catch(() => {
          if (!stopped) { stopped = true; clearTimeout(timer); secret = ""; failed(); }
        });
        if (targets.length) await send(encryptMessage({ text, files: [] }, me, targets));
      } else if (!stopped && secret && reply.waiting.length) {
        await send(encryptMessage({ text: callId + ":" + secret, files: [] }, me, reply.waiting));
      }
      failures = 0;
    } catch { failures++; }
    if (stopped) return;
    if ((!secret && Date.now() > deadline) || failures >= 8) { failed(); return; }
    const delay = wakePending ? 0 : secret ? 2200 : Date.now() - started < 3000 ? 180 : 550;
    wakePending = false;
    timer = setTimeout(run, delay);
  }
  function run() {
    timer = undefined;
    void sync();
  }
  run();
  return Object.assign(() => { stopped = true; clearTimeout(timer); secret = ""; }, {
    refresh() {
      if (stopped) return;
      if (timer === undefined) { wakePending = true; return; }
      clearTimeout(timer);
      run();
    },
  });
}

export const reactions = ["👍", "❤️", "😂", "👏", "🎉", "✋"];
export const reactionTopic = "pingpingme.reaction.v1";
