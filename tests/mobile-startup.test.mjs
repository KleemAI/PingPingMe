import test from "node:test";
import assert from "node:assert/strict";
import { createPeopleFeed } from "../mobile/src/lib/peopleFeed.ts";

function setup(t) {
  const first = Promise.withResolvers();
  let requests = 0;
  t.mock.method(globalThis, "fetch", async () =>
    ++requests === 1 ? first.promise : Response.json({version: 6, chats: [{id:"new"}]}));
  return {first, requests: () => requests, feed: createPeopleFeed("https://example.invalid", "test")};
}

test("initial socket handshake already covered by the first response costs no second fetch", async t => {
  const {first,requests,feed} = setup(t);
  const pending = feed.load(0);
  await Promise.resolve();
  void feed.load(5);
  first.resolve(Response.json({version:5, chats:[{id:"initial"}]}));
  await pending;
  await feed.load(5);
  assert.equal(requests(), 1);
  assert.equal(feed.snapshot().chats[0].id, "initial");
});

for (const change of [6, undefined]) {
  test(`startup honours ${change ? "newer socket versions" : "manual refresh"}`, async t => {
    const {first,requests,feed} = setup(t);
    const pending = feed.load(0);
    await Promise.resolve();
    void feed.load(change);
    first.resolve(Response.json({version:5}));
    await pending;
    assert.equal(requests(), 2);
    assert.equal(feed.snapshot().chats[0].id, "new");
  });
}

test("cache cannot replace live data and cannot populate a signed-out feed", async t => {
  const {first,feed} = setup(t);
  const cached = { chats:[{id:"cached"}], groups:[], communities:[], blocked:[], starred:new Set() };
  const anonymous = createPeopleFeed("", null);
  anonymous.seed(cached);
  assert.equal(anonymous.snapshot(), null);
  feed.seed(cached);
  assert.equal(feed.snapshot(), cached);
  first.resolve(Response.json({version:5, chats:[{id:"live"}]}));
  await feed.load(5);
  feed.seed(cached);
  assert.equal(feed.snapshot().chats[0].id, "live");
  assert.equal(feed.revision(), 5);
});

test("a failed sync keeps the current inbox and allows retry", async t => {
  const {first,feed} = setup(t);
  const cached = { chats:[{id:"cached"}], groups:[], communities:[], blocked:[], starred:new Set() };
  feed.seed(cached);
  first.resolve(new Response(null, {status:503}));
  await feed.load(6);
  assert.equal(feed.snapshot(), cached);
  await feed.load(6);
  assert.equal(feed.snapshot().chats[0].id, "new");
});
