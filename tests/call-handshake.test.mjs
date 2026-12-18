import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { newDevice, decryptMessage } from "../mobile/src/lib/e2eCore.ts";

// Metro and Next both resolve the extensionless TypeScript import.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "../lib/e2eCore" && context.parentURL?.endsWith("/shared/secureCall.ts")) {
      return next(specifier + ".ts", context);
    }
    return next(specifier, context);
  },
});
const {prepareCallKeys, secureCall} = await import("../mobile/src/shared/secureCall.ts");
hooks.deregister();

test("a peer answering during room load gets a sealed packet before the caller UI mounts", async () => {
  const caller = { id: "a", ...newDevice() };
  const peer = { id: "b", ...newDevice() };
  const packets = new Map();
  let accepted = false;
  const seeded = Promise.withResolvers();
  const request = async (path, init) => {
    const { envelope } = JSON.parse(init.body);
    if (envelope) {
      for (const id of Object.keys(envelope.keys)) {
        if (!packets.has(id)) packets.set(id, envelope);
      }
    }
    const result = { seed: !packets.size, packet: packets.get("a"),
      waiting: accepted && !packets.has("b") ? [{ id:"b", key:peer.publicKey }] : [] };
    if (packets.has("a")) seeded.resolve();
    return Response.json(result);
  };
  const device = Promise.resolve(caller);
  const early = prepareCallKeys("demo", device, request);
  await seeded.promise;
  assert.equal(packets.has("b"), false);
  accepted = true;
  early.refresh();
  const prepared = await early.take();
  assert.equal(early.take(), undefined);
  const own = decryptMessage(prepared.reply.packet, caller);
  assert.ok(own.text.startsWith("demo:"));
  assert.equal(decryptMessage(packets.get("b"), peer).text, own.text);
});

test("cancellation before device readiness makes no requests and publishes no media", async () => {
  const device = Promise.withResolvers();
  let calls = 0;
  const count = () => { calls++; };
  const early = prepareCallKeys("demo", device.promise, count);
  const stop = secureCall("demo", device.promise, count, count, count, early);
  early.cancel();
  stop();
  early.refresh();
  stop.refresh();
  device.resolve({ id:"a", ...newDevice() });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 0);
});
