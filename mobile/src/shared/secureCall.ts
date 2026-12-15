import { decryptMessage, encryptMessage, newDevice, publicKeyOf, type MyDevice, type DeviceKey, type E2EEnvelope } from "../lib/e2eCore";

type Reply = { seed: boolean; waiting: DeviceKey[]; packet?: E2EEnvelope };
type Request = (path: string, init: RequestInit) => Promise<Response>;

// The authenticated API carries a sealed secret only to devices currently in this call.
// Everyone who has it can admit late joiners, even after the creator leaves.
export function secureCall(callId: string, device: Promise<MyDevice | null>, request: Request,
  ready: (key: string, verification: string) => Promise<void>, failed: () => void) {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;
  let secret = "";
  let failures = 0;
  const deadline = Date.now() + 25000;
  async function exchange(envelope?: E2EEnvelope): Promise<Reply> {
    const r = await request("/calls/" + encodeURIComponent(callId) + "/keys", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ envelope }),
    });
    if (!r.ok) throw Error("Call keys unavailable");
    return r.json();
  }
  async function sync() {
    try {
      const me = await device;
      if (!me) throw Error("Device key unavailable");
      if (stopped) return;
      let reply = await exchange();
      if (reply.seed && !stopped && !secret) {
        const value = newDevice().secretKey;
        reply = await exchange(encryptMessage({ text: callId + ":" + value, files: [] }, me, []));
      }
      if (stopped) return;
      if (!secret && reply.packet) {
        const text = decryptMessage(reply.packet, me)?.text ?? "";
        if (!text.startsWith(callId + ":")) throw Error("Incorrect call");
        const value = text.slice(callId.length + 1);
        const code = publicKeyOf(value).slice(0, 12).match(/.{4}/g)!.join(" ");
        await ready(value, code);
        secret = value;
      }
      if (!stopped && secret && reply.waiting.length) {
        await exchange(encryptMessage({ text: callId + ":" + secret, files: [] }, me, reply.waiting));
      }
      failures = 0;
    } catch { failures++; }
    if (stopped) return;
    if ((!secret && Date.now() > deadline) || failures >= 8) { failed(); return; }
    timer = setTimeout(sync, secret ? 2200 : 550);
  }
  void sync();
  return () => { stopped = true; clearTimeout(timer); secret = ""; };
}

export const reactions = ["👍", "❤️", "😂", "👏", "🎉", "✋"];
export const reactionTopic = "pingpingme.reaction.v1";
