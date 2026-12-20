import assert from "node:assert/strict";
import { test } from "node:test";
import { challenge, observe } from "../public/p2p-camera/motion.mjs";

const front = { count: 1, centered: true, open: true, shut: false, turn: 0, lids: [.08, .08] };
const blink = { ...front, open: false, shut: true, lids: [.02, .02] };
const turn = { ...front, turn: .23 };

function run(direction = "left") {
  const check = challenge(direction);
  let time = 0;
  return (frame, frames = 1) => {
    let result;
    for (let i = 0; i < frames; ++i) {
      time += 100;
      result = check.update(frame, time);
    }
    return result;
  };
}

test("no face fails after six seconds, multiple faces after 2.5 seconds", () => {
  for (const [count, samples] of [[0, 60], [2, 25]]) {
    const next = run();
    assert.equal(next({count}, samples).failed, false);
    assert.equal(next({count}).failed, true);
  }
});

test("a still face, a turned photo and intermittent face detections never pass", () => {
  for (const frame of [front, turn, blink]) {
    const next = run();
    for (let i = 0; i < 250; ++i) assert.ok(!next(frame).done);
  }
  const next = run();
  for (let i = 0; i < 25; ++i) {
    assert.equal(next(front, 5).step, 0);
    assert.equal(next({count:0}).step, 0);
  }
});

test("one uninterrupted blink, requested turn and return are required", () => {
  for (const direction of ["left", "right"]) {
    const next = run(direction);
    const sign = direction === "left" ? 1 : -1;
    assert.equal(next(front, 7).step, 1);
    assert.equal(next(blink, 2).step, 1);
    assert.equal(next(front, 2).step, 2);
    assert.equal(next({...turn, turn: sign * -.23}, 6).step, 2);
    assert.equal(next({...turn, turn: sign * .23}, 4).step, 3);
    assert.equal(next(front, 5).step, 3);
    assert.equal(next(front).done, true);
  }
});

test("one blink sample or a high blink score with open lids is insufficient", () => {
  const next = run();
  next(front, 8);
  next(blink);
  assert.equal(next(front, 5).step, 1);
  next({...blink, lids: [.08, .02]}, 5);
  assert.equal(next(front, 5).step, 1);
  assert.equal(next(turn, 6).step, 1);
});

test("a lost or extra face invalidates progress, including just before completion", () => {
  for (const count of [0, 2]) {
    const next = run();
    next(front, 8);
    next(blink, 3);
    next(front, 2);
    next(turn, 5);
    assert.equal(next(front, 4).step, 3);
    assert.equal(next({count}).step, 0);
    assert.equal(next(front, 7).step, 1);
  }
});

test("check actual eyelids and face geometry as well as expression scores", () => {
  const points = [];
  points[1] = {x: .5, y: .5};
  points[33] = {x: .35,y: .34};
  points[263] = {x: .65,y:.34};
  points[13] = {x:.5,y:.62};
  points[10] = {y:.15};
  points[152] = {y:.78};
  points[145] = points[374] = {y:.35};
  points[159] = points[386] = {y:.34};
  const sample = {faceLandmarks: [points], faceBlendshapes: [{categories: [
    {categoryName: "eyeBlinkLeft", score: .94}, {categoryName: "eyeBlinkRight", score: .8},
  ]}]};
  assert.ok(observe(sample).shut);
  assert.ok(observe(sample).lids.every(gap => gap > 0 && gap < .04));
  sample.faceBlendshapes[0].categories[1].score = .08;
  assert.equal(observe(sample).shut, false);
  points[13].y = .29;
  assert.equal(observe(sample).count, 0);
  sample.faceLandmarks.push(points);
  assert.equal(observe(sample).count, 2);
});

const enabled = process.env.P2P_FACE_CAMERA === "true" && !!process.env.API_URL;
test("camera attempts are local, seller-scoped, single use and keep ads pending", { skip: !enabled }, async () => {
  const root = new URL(process.env.API_URL);
  assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(root.hostname));
  const api = root.origin + "/api/v1";
  const post = (path, data, token) => fetch(api + path, {
    method: "POST", headers: { "content-type": "application/json", ...(token && { authorization: "Bearer " + token }) },
    body: JSON.stringify(data),
  });
  const state = async token => (await fetch(api + "/p2p", {headers: { authorization: "Bearer " + token }})).json();
  const login = async email => (await (await post("/auth/login", {email, password: "demo123"})).json()).accessToken;
  const camera = (token, payload) => post("/actions", {type: "p2p.face.camera", payload}, token);
  const seller = await login("farhan@metroelec.in");
  const buyer = await login("nisha@company.in");
  const customer = await login("rahul@example.in");
  assert.ok(seller && buyer && customer);
  const created = await post("/actions", {type: "p2p.ad.create", payload: {
    side: "sell", product: "Sample camera test", price: 100, totalQty: 2, minAmount: 100, maxAmount: 200,
    payments: ["UPI"], payWindowMin: 15,
  }}, seller);
  assert.equal(created.status, 200);
  const { result: id } = await created.json();
  const reset = () => camera(seller, {step:"reset"});
  await reset();
  assert.equal((await state(seller)).faceCamera, "ready");
  assert.equal((await state(seller)).faceSimulation, undefined);
  assert.equal((await camera(buyer, {step:"begin"})).status, 403);
  assert.equal((await post("/actions", {type:"p2p.face.simulate",payload:{scenario:"live"}},seller)).status, 400);
  const begin = async () => (await (await camera(seller, {step:"begin"})).json()).result;
  const old = await begin();
  const attempt = await begin();
  assert.match(attempt, /^(left|right)-/);
  const finish = {step:"finish", attempt, result:"no_face"};
  assert.equal((await camera(seller, {...finish, attempt:old})).status, 409);
  assert.equal((await camera(customer, finish)).status, 409);
  assert.equal((await camera(seller, {...finish, photo:"invalid"})).status, 400);
  assert.equal((await camera(seller, finish)).status, 200);
  assert.equal((await state(seller)).faceCamera, "no_face");
  assert.equal((await camera(seller, finish)).status, 409);
  const retry = await begin();
  await new Promise(resolve=>setTimeout(resolve, 1100));
  assert.equal((await camera(seller, {step:"finish", attempt:retry, result:"passed"})).status, 200);
  const saved = await state(seller);
  assert.equal(saved.faceCamera, "passed");
  assert.equal(saved.ads.find(ad => ad.id === id).pendingReason, "verification");
  assert.ok(!(await state(buyer)).ads.some(ad => ad.id === id));
  assert.equal((await camera(seller, {step:"begin"})).status, 409);
  await reset();
});
