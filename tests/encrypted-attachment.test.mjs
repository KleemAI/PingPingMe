import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// Exercise the actual attachment reader and encryption with a simulated Android picker.
const sdk = {
  "react-native": 'export const Platform = { OS: "android" }',
  "expo-file-system": 'export const Paths = {}; export class File { constructor(uri) { this.uri = uri; } }',
  "expo-image-manipulator": "export const ImageManipulator = {}, SaveFormat = {};",
  "expo-crypto": 'export { randomBytes as getRandomBytes } from "node:crypto";',
  "../../modules/call-notify": "export const CallNotify = null;",
  "./storage": "export const storage = {};",
  "./store": "export function useStore() {}",
  "./people": "export const E2E_GROUP_LIMIT = 20;",
};
const hooks = registerHooks({
  resolve(name, context, next) {
    if (Object.hasOwn(sdk, name)) return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(sdk[name]) };
    if (name === "./media" || name === "./e2eCore") return next(name + ".ts", context);
    return next(name, context);
  },
});
const { File } = await import("expo-file-system");
const { uploadEncrypted } = await import("../mobile/src/lib/e2e.ts");
const { decryptFile, E2E_MIME } = await import("../mobile/src/lib/e2eCore.ts");
hooks.deregister();

const picked = { uri: "content://example.provider/document/primary%3ADownload%2FTest%20file.pdf", name: "Test file.pdf", mimeType: "application/pdf" };
const bytes = new TextEncoder().encode("%PDF-1.7\n%%EOF");

for (const uri of [picked.uri, "file:///cache/Test%20file.pdf"]) {
  test("encrypted attachment reads " + uri.split(":")[0] + " and uploads only the encrypted bytes", async t => {
    const reads = [];
    File.prototype.bytes = async function () {
      reads.push(this.uri);
      if (this.uri.includes("/cache/Test%20")) throw Error("Missing 'READ' permission");
      return bytes;
    };
    let part;
    t.mock.method(FormData.prototype, "append", (field, value) => {
      assert.equal(field, "file");
      part = value;
    });
    const sent = await uploadEncrypted({ ...picked, uri }, async () => Response.json({ id: "attachment" }));
    assert.deepEqual(reads, uri === picked.uri ? [uri] : [uri, decodeURI(uri)]);
    assert.equal(part.name, "encrypted.bin");
    assert.equal(part.type, E2E_MIME);
    const uploaded = await part.bytes();
    assert.notDeepEqual(uploaded, bytes);
    assert.deepEqual(decryptFile(uploaded, sent.e2e.key, sent.e2e.nonce), bytes);
    assert.equal(sent.name, picked.name);
    assert.equal(sent.mime, picked.mimeType);
  });
}

test("an expired document grant shows a recovery action and never starts an upload", async t => {
  const reads = [];
  File.prototype.bytes = async function () {
    reads.push(this.uri);
    throw Error("Missing 'READ' permission");
  };
  const fetch = t.mock.method(globalThis, "fetch", async () => { throw Error("Unexpected fetch"); });
  const upload = t.mock.fn();
  await assert.rejects(uploadEncrypted(picked, upload), /Save it to Downloads and select it again/);
  assert.deepEqual(reads, [picked.uri]);
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(upload.mock.callCount(), 0);
});
