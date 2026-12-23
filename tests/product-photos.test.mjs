import { test } from "node:test";
import assert from "node:assert/strict";
import { browserProductPhoto, makeCover, PHOTO_LIMIT, PHOTO_QUALITY, photoPlan, productPhotos, uploadPhotos } from "../mobile/src/shared/productPhotos.ts";

test("legacy cover, empty product and reordering a ten-photo gallery", () => {
  const photos = Array.from({ length: PHOTO_LIMIT }, (_, i) => ({ id: String(i) }));
  assert.equal(photos.length, 10);
  assert.deepEqual(productPhotos(), []);
  assert.deepEqual(productPhotos({ image: photos[0] }), [photos[0]]);
  assert.deepEqual(productPhotos({ image: photos[0], images: photos }), photos);
  assert.deepEqual(makeCover(photos, 9), [photos[9], ...photos.slice(0, 9)]);
});

test("large photos preserve proportions, never upscale and keep small JPEGs and animated formats", () => {
  assert.equal(PHOTO_QUALITY, 0.92);
  assert.deepEqual(photoPlan(4000, 3000, "image/jpeg"), { width: 2560, height: 1920, mime: "image/jpeg" });
  assert.deepEqual(photoPlan(3000, 4000, "image/png"), { width: 1920, height: 2560, mime: "image/png" });
  assert.equal(photoPlan(1400, 900, "image/jpeg", 150000), null);
  assert.equal(photoPlan(4000, 3000, "image/gif"), null);
  assert.equal(photoPlan(4000, 3000, "image/webp"), null);
  assert.deepEqual(photoPlan(750, 500, "image/heic"), { width: 750, height: 500, mime: "image/jpeg" });
});

test("the browser keeps the original if encoding saves no space and releases the bitmap", async (t) => {
  let bytes = 800000;
  let closes = 0;
  const canvas = {
    getContext: () => ({ drawImage() {} }),
    toBlob: (done, type) => done(new Blob([new Uint8Array(bytes)], { type })),
  };
  globalThis.createImageBitmap = async () => ({ width: 4000, height: 3000, close: () => closes++ });
  globalThis.document = { createElement: () => canvas };
  t.after(() => { delete globalThis.createImageBitmap; delete globalThis.document; });
  const original = new File([new Uint8Array(700000)], "cover.jpg", { type: "image/jpeg" });
  assert.equal(await browserProductPhoto(original), original);
  bytes = 420000;
  const smaller = await browserProductPhoto(original);
  assert.equal(smaller.size, bytes);
  assert.equal(smaller.type, "image/jpeg");
  assert.equal(canvas.width, 2560);
  assert.equal(canvas.height, 1920);
  assert.equal(closes, 2);
});

test("a failed batch never returns a partial list and retry uses previous uploads", async () => {
  const cache = new WeakMap();
  const photos = [{ id: "old" }, { asset: { n: "first" }, edited: true }, { asset: { n: "last" } }];
  const calls = [];
  const send = async (asset, edited) => {
    calls.push([asset.n, edited]);
    if (calls.length === 2) throw new Error("network");
    return { id: asset.n };
  };
  await assert.rejects(uploadPhotos(photos, cache, send, () => {}), /network/);
  assert.deepEqual(await uploadPhotos(makeCover(photos, 1), cache, send, () => {}), ["first", "old", "last"]);
  assert.deepEqual(calls, [["first", true], ["last", false], ["last", false]]);
});
