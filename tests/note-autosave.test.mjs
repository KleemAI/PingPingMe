import assert from "node:assert/strict";
import test from "node:test";
import { createNoteAutosave, initialDraft } from "../mobile/src/lib/noteAutosave.ts";

function setup(t, { note, write, lock } = {}) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const requests = [];
  const states = [];
  const queue = createNoteAutosave(initialDraft(note), note, async (payload) => {
    requests.push(payload);
    return write ? write(payload) : { id: "one", updatedAt: requests.length };
  }, lock ?? { isUnlocked: () => false }, state => states.push(state));
  return { ...queue, requests, states };
}

test("blank notes are ignored, title and formatted body edits autosave to the same note", async t => {
  const q = setup(t);
  q.edit({ title: " " });
  await q.flush();
  assert.equal(q.requests.length, 0);
  q.edit({ title: "A" });
  t.mock.timers.tick(500);
  q.edit({ title: "Ab" });
  t.mock.timers.tick(500);
  await Promise.resolve();
  assert.equal(q.requests.length, 0);
  t.mock.timers.tick(150);
  await Promise.resolve();
  assert.equal(q.requests[0].title, "Ab");
  await q.flush();
  q.edit({ title: "", note: "Body", noteHtml: "<b>Body</b>" });
  assert.equal(await q.flush(), true);
  assert.deepEqual(q.requests[1], { id: "one", updatedAt: 1, title: "", note: "Body", noteHtml: "<b>Body</b>" });
  await q.flush();
  assert.equal(q.requests.length, 2);
  assert.deepEqual(q.states.at(-1), { id: "one", saving: false, pending: false, error: "" });
});

test("continuous typing saves within four seconds, and close drains edits during a slow create", async t => {
  const first = Promise.withResolvers();
  const q = setup(t, { write: p => p.id ? { id: p.id, updatedAt: 8 } : first.promise });
  for (let i = 0; i < 8; i++) {
    q.edit({ note: String(i) });
    t.mock.timers.tick(500);
  }
  await Promise.resolve();
  assert.equal(q.requests.length, 1);
  q.edit({ note: "new" });
  q.edit({ note: "newest" });
  const closing = q.flush();
  assert.equal(q.requests.length, 1);
  first.resolve({ id: "created", updatedAt: 7 });
  assert.equal(await closing, true);
  assert.equal(q.requests.length, 2);
  assert.deepEqual(q.requests[1], { id: "created", updatedAt: 7, title: "", note: "newest", noteHtml: undefined });
});

test("typing during a slow autosave still waits for a pause before writing again", async t => {
  const first = Promise.withResolvers();
  const q = setup(t, { write: p => p.id ? { id: p.id, updatedAt: 8 } : first.promise });
  q.edit({ note: "Start" });
  t.mock.timers.tick(650);
  await Promise.resolve();
  q.edit({ note: "More" });
  first.resolve({ id: "created", updatedAt: 7 });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(q.requests.length, 1);
  assert.equal(q.states.at(-1).pending, true);
  q.edit({ note: "More text" });
  t.mock.timers.tick(650);
  await Promise.resolve();
  assert.equal(q.requests.length, 2);
  assert.equal(q.requests[1].id, "created");
  assert.equal(q.requests[1].note, "More text");
  assert.equal(await q.flush(), true);
});

test("failure keeps the draft and the last confirmed version for retry", async t => {
  let offline = true;
  const q = setup(t, { note: { id: "one", updatedAt: 99, title: "Old" }, write: () => {
    if (offline) throw new Error("Offline");
    return { id: "one", updatedAt: 100 };
  } });
  q.edit({ title: "Edited" });
  assert.equal(await q.flush(), false);
  assert.equal(q.states.at(-1).error, "Offline");
  offline = false;
  assert.equal(await q.flush(), true);
  assert.deepEqual(q.requests[0], q.requests[1]);
  assert.equal(q.requests[1].updatedAt, 99);
  q.edit({ title: "", note: " " });
  assert.equal(await q.flush(), false);
  q.edit({ note: "x".repeat(2001) });
  assert.equal(await q.flush(), false);
  assert.equal(q.requests.length, 2);
});

test("enabling the lock cancels plaintext autosave until the key is available", async t => {
  let unlocked = false;
  const q = setup(t, { lock: {
    isUnlocked: () => unlocked,
    sealNote: () => {
      if (!unlocked) throw new Error("Unlock first");
      return { enc: "sealed", keyId: "key" };
    },
  } });
  q.edit({ title: "Private", note: "Body" });
  q.edit({ locked: true });
  t.mock.timers.tick(5000);
  await Promise.resolve();
  assert.equal(q.requests.length, 0);
  assert.equal(await q.flush(), false);
  assert.equal(q.requests.length, 0);
  unlocked = true;
  assert.equal(await q.flush(), true);
  assert.deepEqual(q.requests, [{ id: undefined, updatedAt: undefined, enc: "sealed", keyId: "key" }]);
});

test("deleting a freshly autosaved note cancels pending edits", async t => {
  const q = setup(t);
  q.edit({ note: "First" });
  await q.flush();
  q.edit({ note: "Second" });
  const removed = [];
  await q.remove(async id => removed.push(id));
  t.mock.timers.tick(5000);
  await Promise.resolve();
  assert.deepEqual(removed, ["one"]);
  assert.equal(q.requests.length, 1);
});
