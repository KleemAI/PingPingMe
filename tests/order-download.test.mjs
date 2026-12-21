// Exercise the mobile download logic with a fake Android document provider.
// A physical device is still needed to check the platform's picker and storage permissions.
import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";

const sdk = {
  "react-native": 'export const Platform = { OS: "android" }',
  "expo-file-system": `
    export const Paths = { cache: "cache" };
    export class File {
      constructor(parent, name) { this.parent = parent; this.name = name; }
    }
    export class Directory {
      create() { this.exists = true; }
      delete() { this.exists = false; }
    }`,
};
const hooks = registerHooks({
  resolve(name, context, next) {
    if (Object.hasOwn(sdk, name)) return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(sdk[name]) };
    return next(name, context);
  },
});
const { File, Directory } = await import("expo-file-system");
const { saveOrderFile } = await import("../mobile/src/lib/orderDownload.ts");
hooks.deregister();

const product = { id: "f_qa", name: "Course notes.txt", mime: "text/plain", size: 7 };
function fixture({ cancelled, size = product.size, duplicate } = {}) {
  const toasts = [], transfers = [], copies = [], folder = {};
  Directory.pickDirectoryAsync = async () => {
    if (cancelled) throw Error("The file picker was cancelled by the user");
    return folder;
  };
  File.createDownloadTask = (url, destination, options) => {
    transfers.push({ url, destination, options });
    return { downloadAsync: async () => ({
      size, copy: async (target, copyOptions) => {
        assert.equal(target, folder);
        assert.ok(!copyOptions?.overwrite);
        if (duplicate) throw Error("Destination already exists");
        copies.push(destination.name);
      },
    }) };
  };
  const session = { server: "https://api.example.invalid/", token: "dummy", toast: (...args) => toasts.push(args) };
  return { run: () => saveOrderFile(session, product), toasts, transfers, copies };
}

test("save an order file with the original name and clean up the cache", async () => {
  const f = fixture();
  await f.run();
  const [request] = f.transfers;
  assert.equal(request.url, "https://api.example.invalid/api/v1/files/f_qa");
  assert.equal(request.options.headers.Authorization, "Bearer dummy");
  assert.deepEqual(f.copies, [product.name]);
  assert.equal(request.destination.parent.exists, false);
  assert.deepEqual(f.toasts, [["Saved Course notes.txt"]]);
});

test("cancelling the Android picker makes no request", async () => {
  const f = fixture({ cancelled: true });
  await f.run();
  assert.deepEqual(f.transfers, []);
  assert.deepEqual(f.toasts, []);
});

test("an interrupted download is never copied into the selected folder", async () => {
  const f = fixture({ size: 3 });
  await f.run();
  assert.deepEqual(f.copies, []);
  assert.equal(f.transfers[0].destination.parent.exists, false);
  assert.equal(f.toasts[0][1], "error");
});

test("existing files are preserved and a different destination is suggested", async () => {
  const f = fixture({ duplicate: true });
  await f.run();
  assert.deepEqual(f.copies, []);
  assert.equal(f.transfers[0].destination.parent.exists, false);
  assert.match(f.toasts[0][0], /another folder/);
});
