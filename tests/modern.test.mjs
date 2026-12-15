import { readFile } from "node:fs/promises";
import { test } from "node:test";
import assert from "node:assert/strict";
import palette from "../mobile/src/shared/palette.json" with { type: "json" };
import { callDirectory } from "../mobile/src/shared/calls.ts";
import { arrange, countInboxes, hasUnread, indexPrefs, liveTab, unreadChats } from "../mobile/src/shared/chatList.ts";

test("manual unread marks match filters and folder badges across chat types", () => {
  const rows = ["conv", "pm", "group"].map(kind => ({ kind, id: "same", unread: 0 }));
  const ix = indexPrefs({ chats: rows.map(row => ({ ...row, unread: true, folders: ["work"] })) });
  for (const row of rows) {
    assert.equal(hasUnread(ix, row.kind, row), true);
    assert.equal(hasUnread(indexPrefs(null), row.kind, row), false);
  }
  const db = {
    contacts: [{id: "c", type: "customer"}, {id: "b", type: "business"}, {id: "x", type: "business", blockedAt: 1}],
    conversations: [{...rows[0], contactId: "c"}, {id: "2", contactId: "b", unread: 4}, {id: "3", contactId: "x", unread: 2}],
  };
  rows[2].unread = 5;
  assert.equal(unreadChats(rows, ix, "work", r => r, r => r.unread), 3);
  assert.equal(unreadChats(rows, ix, "other", r => r, r => r.unread), 0);
  assert.deepEqual(countInboxes(ix, db, [{...rows[1], messages: [{}]}], [rows[2]]), {customer: 3, business: 1});
  assert.deepEqual(countInboxes(ix, db, [{...rows[1], messages: []}], []), {customer: 1, business: 1});
});

test("folder pins respect chat type and deleted folders fall back to All", () => {
  const rows = ["pm", "conv", "group"].map((kind, at) => ({kind, id: "same", at}));
  const ix = indexPrefs({folders: [{id: "work"}], chats: [{...rows[0], pinnedAt: 1, folders: ["work"]}, {...rows[2], folders: ["work"]}]});
  assert.deepEqual(arrange(rows, ix, liveTab(ix, "work"), r => r, r => r.at), [rows[0], rows[2]]);
  assert.equal(hasUnread(ix, "conv", {...rows[1], unread: 0}), false);
  assert.equal(liveTab(indexPrefs(null), "work"), "all");
});

function luminance(hex) {
  const channels = hex.slice(1).match(/../g).map(n => parseInt(n, 16) / 255)
    .map(n => n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4);
  return channels.reduce((sum, n, i) => sum + n * [0.2126, 0.7152, 0.0722][i], 0);
}

for (const [mode, colors] of Object.entries(palette)) {
  test(mode + " text, bubbles and button labels meet contrast requirements", () => {
    for (const [a, b] of [["text", "card"], ["text", "screen"], ["text", "bubbleIn"],
      ["text", "bubbleOut"], ["text", "bubbleReseller"], ["text", "input"],
      ["text", "accentSoft"], ["noteText", "note"], ["text", "note"], ["muted", "card"], ["muted", "screen"], ["accentStrong", "card"],
      ["primary", "onPrimary"], ["accent", "white"]]) {
      const x = luminance(colors[a]), y = luminance(colors[b] ?? "#FFFFFF");
      assert.ok((Math.max(x, y) + .05) / (Math.min(x, y) + .05) >= 4.5, a + "/" + b);
    }
  });
}

test("dark panel labels remain readable over the brightest gradient stops", () => {
  const { backdrop, surface, text, muted, accentStrong } = palette.dark;
  const [, opacity] = surface.match(/^rgba\(255,255,255,([\d.]+)\)$/);
  const stops = backdrop.match(/#[0-9a-f]{6}/gi);
  assert.ok(stops.length >= 2);
  for (const stop of stops) {
    // Composite the white surface tint and the brightest point of its sheen.
    const alpha = 1 - (1 - Number(opacity)) * (1 - 0.04);
    const panel = "#" + stop.slice(1).match(/../g).map(channel =>
      Math.round(parseInt(channel, 16) * (1 - alpha) + 255 * alpha).toString(16).padStart(2, "0")
    ).join("");
    for (const label of [text, muted, accentStrong]) {
      assert.ok((luminance(label) + .05) / (luminance(panel) + .05) >= 4.5, label + "/" + panel);
    }
  }
});

test("call directory respects blocked peers, announcement permissions and deleted logs", () => {
  const log = { media: "audio", outcome: "completed", durationMs: 65000 };
  const peer = { id: "thread", with: { name: "Alice", id: "user" },
    messages: [{ call: log, createdAt: 1 }, { call: log, createdAt: 3, deleted: true }] };
  const group = { id: "group", name: "Studio", canSend: true, messages: [{ call: log, createdAt: 2 }] };
  const rows = callDirectory([peer, { ...peer, blocked: true }], [group, { ...group, announcement: true }, { ...group, canSend: false }]);
  assert.deepEqual(rows.map(r => r.id), ["group", "thread"]);
  assert.equal(rows[1].target.userId, "user");
  assert.equal(rows[1].subtitle, "Voice · 1:05");
  assert.deepEqual(callDirectory(null, []), []);
});

import { indexMessages } from "../mobile/src/shared/inbox.ts";
test("previews skip reseller-only messages and retain failed send signals", () => {
  const { latest, failedIds } = indexMessages([
    { conversationId: "c", audience: "customer", status: "failed" },
    { conversationId: "c", audience: "reseller", status: "sent" },
  ]);
  assert.equal(latest.get("c").audience, "customer");
  assert.equal(failedIds.has("c"), true);
});

test("served Office controls match the editor sources", async () => {
  for (const name of ["pdf", "scan", "sheet"]) {
    const html = folder => readFile(new URL("../" + folder + "/" + name + ".html", import.meta.url), "utf8");
    const [source, served] = await Promise.all([html("office-editor/src"), html("backend/public/office")]);
    assert.ok(source.replaceAll("\r\n", "\n") === served.replaceAll("\r\n", "\n"), name + " controls out of sync");
  }
});
