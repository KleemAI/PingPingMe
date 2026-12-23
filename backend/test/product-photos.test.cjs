// Compile the API first. These tests run the services against in-memory fixtures only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { FilesService } = require("../dist/files/files.service");
const { CatalogService } = require("../dist/catalog/catalog.service");
const { P2PService } = require("../dist/p2p/p2p.service");
const { photoFields } = require("../dist/common/product-photos");
const { toProduct } = require("../dist/database/mappers");
const { SettingsEntity } = require("../dist/database/entities");

const ids = Array.from({ length: 10 }, (_, i) => "file_" + i);
const ad = { side: "sell", product: "Test item", price: 30, totalQty: 3, minAmount: 30, maxAmount: 90, payments: ["UPI"], payWindowMin: 30 };
const product = { name: "Test item", category: "Electronics" };
const files = new FilesService();
const p2p = new P2PService(null, files);
const catalog = new CatalogService({ log: async () => {} }, files);
const order = (photo) => photoFields(photo).images.map((p) => p.id);

function fixture() {
  const rows = ids.map((id) => ({ id, name: id + ".jpg", mime: "image/jpeg", size: 100, uploadedBy: "seller" })).reverse();
  rows.push({ ...rows[0], id: "pdf", mime: "application/pdf" }, { ...rows[0], id: "foreign", uploadedBy: "someone" });
  const em = {
    find: async (_, opts) => rows.filter((f) => opts.where.id.value.includes(f.id)),
    findOne: async (type) => type === SettingsEntity ? { categories: ["Electronics"] } : em.item,
    count: async () => 0,
    insert: async (_, item) => { em.item = item; },
    save: async (item) => { em.item = item; },
  };
  return { em, user: { id: "seller", role: "customer" } };
}

test("P2P creates ten photos in order, edits the cover, preserves on omitted field and clears explicitly", async () => {
  const tx = fixture();
  const id = await p2p.createAd(tx, { ...ad, images: ids });
  assert.deepEqual(order(tx.em.item.image), ids);
  const { image } = photoFields(tx.em.item.image);
  assert.equal(image.id, ids[0]);
  assert.equal(image.additional, undefined);
  await p2p.updateAdOptions(tx, { id, images: [ids[3], ids[1]] });
  await p2p.updateAdOptions(tx, { id, askEmail: true });
  assert.deepEqual(order(tx.em.item.image), [ids[3], ids[1]]);
  await p2p.updateAdOptions(tx, { id, images: [] });
  assert.equal(tx.em.item.image, null);
});

test("both APIs still accept one legacy image and products without photos", async () => {
  const tx = fixture();
  for (const [service, method, item] of [[p2p, "createAd", ad], [catalog, "save", product]]) {
    await service[method](tx, { ...item, image: ids[0] });
    assert.deepEqual(order(tx.em.item.image), [ids[0]]);
    await service[method](tx, item);
    assert.equal(tx.em.item.image, null);
  }
});

test("team catalog keeps the gallery when hiding, lets another editor reorder existing photos, and clears it", async () => {
  const tx = fixture();
  tx.user.role = "admin";
  const id = await catalog.save(tx, { ...product, images: ids });
  assert.deepEqual(toProduct(tx.em.item).images.map((p) => p.id), ids);
  await catalog.save(tx, { ...product, id, active: false });
  assert.deepEqual(order(tx.em.item.image), ids);
  tx.user.id = "other-editor";
  await catalog.save(tx, { ...product, id, images: ids.slice().reverse() });
  assert.equal(toProduct(tx.em.item).image.id, ids[9]);
  await catalog.save(tx, { ...product, id, images: [] });
  assert.equal(toProduct(tx.em.item).image, undefined);
});

test("neither API accepts overflow, duplicates, invalid IDs, a non-photo or another user's upload", async () => {
  const tx = fixture();
  for (const images of [[...ids, "extra"], [ids[0], ids[0]], [null], "id", null, ["missing"], [ids[0], "pdf"], ["foreign"]]) {
    await assert.rejects(p2p.createAd(tx, { ...ad, images }));
    await assert.rejects(catalog.save({ ...tx, user: { ...tx.user, role: "admin" } }, { ...product, images }));
  }
  assert.equal(tx.em.item, undefined);
});
