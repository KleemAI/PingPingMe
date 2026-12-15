// Use a clean directory and force the built-in demo backend for destructive acceptance tests.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";

const routes = JSON.parse(await readFile(".next/routes-manifest.json", "utf8"));
assert.ok(!JSON.stringify(routes.rewrites).includes("/api/"), "Build with API_URL empty before running demo checks");
const env = { ...process.env, API_URL: "", ALLOW_RESET: "1", DATA_DIR: await mkdtemp(join(tmpdir(), "bm-demo-")), BASE_URL: "http://127.0.0.1:39841" };
const start = args => spawn(process.execPath, args, { stdio: "inherit", env });
const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "39841"], { env, stdio: ["ignore", "pipe", "inherit"] });
try {
  let ready = false;
  server.stdout.on("data", data => {
    process.stdout.write(data);
    if (data.toString().includes("Ready in")) ready = true;
  });
  for (let attempt = 0; attempt < 60; attempt++) {
    if (server.exitCode !== null) throw Error("Demo server exited");
    if (ready && await fetch(env.BASE_URL + "/login").then(r => r.ok).catch(() => false)) break;
    await delay(500);
  }
  assert.ok(ready && server.exitCode === null, "Isolated server did not start");
  for (const args of [["tests/theme-picker.mjs"], ["tests/ui-smoke.mjs"], ["--test", "tests/acceptance.test.mjs"]]) {
    if (process.argv.includes("--api-only") && args.length === 1) continue;
    if (process.argv.includes("--ui-only") && args.length > 1) continue;
    const [status] = await once(start(args), "exit");
    if (status !== 0) process.exitCode = 1;
  }
} finally {
  server.kill();
}
