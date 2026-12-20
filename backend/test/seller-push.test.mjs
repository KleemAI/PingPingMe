import assert from "node:assert/strict";
import test from "node:test";
import { PushService } from "../dist/push/push.service.js";

// Run after building the API. No network, database or real device is involved.
test("seller-only device receives the approval but no chats, calls or group messages", async () => {
  const rows = [];
  const manager = {
    upsert: (_, row) => rows.push(row),
    query: async sql => sql.includes("group_members") ? [{ user_id: "seller" }] :
      sql.includes("chat_prefs") ? [] : rows,
  };
  const service = new PushService({ manager });
  const sent = [];
  service.deliver = async (tokens, push) => { if (tokens.length) sent.push({ tokens, push }); };
  const scoped = "ExpoPushToken[sellerOnlyTest]";
  const regular = "ExpoPushToken[regularTest]";
  await service.register({ id: "seller" }, "a", scoped, "android", true);
  await service.register({ id: "seller" }, "b", regular, "android");
  for (const type of ["pm", "call", "p2p-order", "group"]) {
    const push = { title: "Test", body: "Private", data: { type, id: "1" } };
    if (type === "group") await service.sendGroup("1", "sender", push);
    else await service.send(["seller"], push);
    assert.deepEqual(sent.splice(0), [{ tokens: [regular], push }]);
  }
  const approval = { title: "Approved", body: "Ready to sell", data: { type: "p2p-verification", approvedAt: "123" } };
  await service.send(["seller"], approval);
  assert.deepEqual(sent, [
    { tokens: [scoped], push: { ...approval, data: { type: "p2p-verification" } } },
    { tokens: [regular], push: approval },
  ]);
});
