import test from "node:test";
import assert from "node:assert/strict";
import { callHistoryView, createPeopleFeed } from "../mobile/src/lib/peopleFeed.ts";

test("call rows disappear before the request settles and stay hidden through a stale refresh", async () => {
  const save = Promise.withResolvers();
  let data = { chats: [{ messages: [{id:"call1"}, {id:"call2"}, {id:"text"}] }], groups: [] };
  const view = callHistoryView(() => data, () => {});
  const pending = view.hideCalls(["call1","call2"], () => save.promise);
  assert.deepEqual(view.snapshot().chats[0].messages, [{id:"text"}]);
  assert.equal(view.snapshot(), view.snapshot());
  save.resolve();
  await pending;
  data = {...data};
  assert.deepEqual(view.snapshot().chats[0].messages, [{id:"text"}]);
  data = {chats:[{messages:[{id:"text"}]}],groups:[]};
  assert.equal(view.snapshot(), data);
});

test("a failed group call deletion restores only its own selection and keeps incoming messages", async () => {
  const save = Promise.withResolvers();
  let data = { chats: [], groups: [{ messages: [{id:"a"}, {id:"b"}] }] };
  const view = callHistoryView(() => data, () => {});
  const failed = view.hideCalls(["a"], () => save.promise);
  await view.hideCalls(["b"], async () => true);
  assert.deepEqual(view.snapshot().groups[0].messages, []);
  data = {chats:[], groups:[{messages:[{id:"a"},{id:"new"}]}]};
  save.reject(new Error("offline"));
  await assert.rejects(failed, /offline/);
  assert.equal(view.snapshot(), data);
});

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
