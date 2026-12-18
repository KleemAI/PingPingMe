// Local database and test push receiver. Only the mail configuration comes from backend/.env.
import { parseEnv } from "node:util";
import { spawn, execFileSync } from "node:child_process";
import { randomBytes, X509Certificate } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, cpSync, rmSync } from "node:fs";
import { createServer as tcpServer, connect } from "node:net";
import { createServer as tlsServer } from "node:tls";
import { createServer as httpServer } from "node:http";
import { get } from "node:https";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const root = fileURLToPath(new URL("../", import.meta.url));
const backend = join(root, "backend");
const dir = join(backend, ".local-https");
const host = "127.0.0.1";
const api = "https://127.0.0.1:4443";
const media = "https://127.0.0.1:7443";
const cert = join(dir, "localhost.crt");
const key = join(dir, "localhost.key");
const stopFile = join(dir, "stop");
const pg = name => join(process.env.PG_BIN || "C:/Program Files/PostgreSQL/18/bin", name + ".exe");
const run = (exe, args, cwd = dir) => execFileSync(exe, args, { cwd, stdio: "inherit", windowsHide: true });
const random = () => randomBytes(32).toString("hex");
const write = (name, data) => writeFileSync(join(dir, name), data, { mode: 0o600 });
const read = name => readFileSync(join(dir, name), "utf8").trim();

function probe(url) {
  return new Promise((resolve, reject) => {
    const req = get(url, { ca: readFileSync(cert), timeout: 4000 }, res => {
      res.resume();
      if (res.statusCode !== 200) reject(Error(url + " returned " + res.statusCode));
      else resolve();
    });
    req.on("timeout", () => req.destroy(Error("Timed out")));
    req.on("error", reject);
  });
}
async function check() {
  await Promise.all([probe(api + "/api/v1/health"), probe(media)]);
  console.log("Verified HTTPS API " + api + "/api/v1/health and LiveKit " + media);
}
if (process.argv[2] === "stop") {
  write("stop", "shutdown");
  process.exit(0);
}
if (process.argv[2] === "check") {
  await check();
  process.exit(0);
}
const listen = (server, port) => new Promise((resolve, reject) => {
  server.once("error", reject).listen(port, host, resolve);
});
for (const port of [4443, 7443, 47881, 47882, 55498, 44199]) {
  const test = tcpServer();
  await listen(test, port);
  await new Promise(resolve => test.close(resolve));
}
mkdirSync(dir, { recursive: true, mode: 0o700 });
rmSync(stopFile, { force: true });
const lk = join(root, "livekit/bin/livekit-server.exe");
if (!existsSync(lk)) throw Error("Install the LiveKit binary in livekit/bin before starting.");
const openssl = process.env.OPENSSL_BIN || "C:/Program Files/Git/usr/bin/openssl.exe";
if (!existsSync(key) || !existsSync(cert) || Date.parse(new X509Certificate(readFileSync(cert)).validTo) < Date.now() + 86400000) {
  run(openssl, ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "90", "-sha256",
    "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1,IP:10.0.2.2",
    "-addext", "basicConstraints=critical,CA:FALSE", "-addext", "extendedKeyUsage=serverAuth",
    "-keyout", key, "-out", cert]);
}
if (!existsSync(join(dir, "secrets.json"))) {
  write("secrets.json", JSON.stringify({ db: random(), jwt: random(), webhook: random(), secret: random(), id: "local" + random().slice(0,16) }));
}
const secrets = JSON.parse(read("secrets.json"));
write("livekit.yaml", [
  "port: 47881", "bind_addresses: [127.0.0.1]", "rtc:", "  tcp_port: 47882", "  force_tcp: true", // USB reverse carries TCP only. Avoid the failed UDP negotiation.
  "  use_external_ip: false", "  enable_loopback_candidate: true",
  "  ips:", "    includes: [127.0.0.1/32]", "keys:", "  " + secrets.id + ": " + secrets.secret,
].join("\n"));
if (!existsSync(join(dir, "pgdata/PG_VERSION"))) {
  write("init.pass", secrets.db);
  try {
    run(pg("initdb"), ["-D", "pgdata", "-U", "dev", "--auth=scram-sha-256", "--locale=C", "--encoding=UTF8", "--pwfile=init.pass"]);
  } finally { rmSync(join(dir, "init.pass"), { force: true }); }
}
run(process.execPath, ["node_modules/typescript/bin/tsc", "--outDir", ".local-https/dist"], backend);
cpSync(join(backend, "public/office"), join(dir, "public/office"), { recursive: true });

const children = [];
let stopping = false;
let database = false;
function shutdown(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) if (child.exitCode === null) child.kill();
  if (database) run(pg("pg_ctl"), ["-D", "pgdata", "stop", "-m", "fast"]);
  process.exit(code);
}
function launch(exe, args, env) {
  const child = spawn(exe, args, { cwd: dir, env, stdio: "inherit", windowsHide: true });
  children.push(child);
  child.on("error", e => { console.error(e.message); shutdown(1); });
  child.on("exit", code => { if (!stopping) shutdown(code || 1); });
}
function developerMail() {
  const path = join(backend, ".env");
  if (!existsSync(path)) return {};
  const settings = parseEnv(readFileSync(path, "utf8"));
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM } = settings;
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS) return {};
  const gmail = SMTP_HOST.toLowerCase() === "smtp.gmail.com";
  return { SMTP_HOST, SMTP_PORT: SMTP_PORT || "587", SMTP_USER,
    SMTP_PASS: gmail ? SMTP_PASS.replace(/\s/g, "") : SMTP_PASS, MAIL_FROM: MAIL_FROM || "" };
}

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) =>
  /^(path|systemroot|windir|userprofile|homedrive|homepath|localappdata|appdata|temp|tmp|comspec|programdata|pathext)$/i.test(k)));
process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
try {
  run(pg("pg_ctl"), ["-D", "pgdata", "-l", "postgres.log", "-o", "-h 127.0.0.1 -p 55498", "start"]);
  database = true;
  launch(lk, ["--config", "livekit.yaml", "--node-ip", host], env);
  // Terminate HTTPS and WSS together. Forward the original HTTP upgrade to LiveKit.
  const proxy = tlsServer({ key: readFileSync(key), cert: readFileSync(cert), minVersion: "TLSv1.2" }, socket => {
    const upstream = connect(47881, host);
    upstream.on("error", () => socket.destroy());
    socket.on("error", () => upstream.destroy());
    socket.on("close", () => upstream.destroy());
    upstream.on("close", () => socket.destroy());
    socket.pipe(upstream).pipe(socket);
  });
  await listen(proxy, 7443);
  // Tests always use /push. Only this development API uses the private relay route.
  const relay = "/push/" + randomBytes(24).toString("hex");
  const pairing = join(dir, "usb-push.sha256");
  const { sendUsb, usbReceipts } = await import("./usb-push.mjs");
  const mock = httpServer(async (req, res) => {
    if (req.method !== "POST" || !["/push", relay].includes(req.url)) return res.writeHead(404).end();
    try {
      let body = "";
      for await (const chunk of req) {
        if (body.length + chunk.length > 1048576) return res.writeHead(413).end();
        body += chunk;
      }
      const messages = JSON.parse(body);
      const hash = req.url === relay && existsSync(pairing) ? readFileSync(pairing, "utf8").trim() : "";
      const optIn = join(dir, "usb-previews.sha256");
      const previews = !!hash && existsSync(optIn) && readFileSync(optIn, "utf8").trim() === hash;
      const namesOptIn = join(dir, "usb-call-names.sha256");
      const callerNames = !!hash && existsSync(namesOptIn) && readFileSync(namesOptIn, "utf8").trim() === hash;
      const data = await sendUsb(messages, hash, false, previews, callerNames);
      const ids = data.map(ticket => ticket.id).filter(Boolean);
      console.log("USB alerts:", ids.length, "simulated:", data.length - ids.length);
      if (ids.length) setTimeout(() => usbReceipts(ids).catch(() => console.warn("USB receipt check failed")), 20000).unref();
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data }));
    } catch { res.writeHead(400).end(); }
  });
  await listen(mock, 44199);
  launch(process.execPath, ["dist/main.js"], {
    ...env, ...developerMail(), NODE_ENV: "development", PORT: "4443", API_HOST: host, API_TLS_CERT: cert, API_TLS_KEY: key,
    NODE_EXTRA_CA_CERTS: cert, COOKIE_SECURE: "true", ALLOW_RESET: "false", SEED_DEMO: "true", DB_SYNC: "true",
    DATABASE_URL: "postgresql://dev:" + secrets.db + "@127.0.0.1:55498/postgres", DB_SSL: "false",
    JWT_SECRET: secrets.jwt, WEBHOOK_SECRET: secrets.webhook, LIVEKIT_API_KEY: secrets.id,
    LIVEKIT_API_SECRET: secrets.secret, LIVEKIT_URL: "wss://127.0.0.1:7443",
    WEB_ORIGIN: "http://127.0.0.1:3000",
    CORS_ORIGINS: "http://localhost:3000,http://127.0.0.1:3000,http://localhost:8081,http://127.0.0.1:8081",
    EXPO_PUSH_URL: "http://127.0.0.1:44199" + relay, TTS_URL: "http://127.0.0.1:4100",
  });
  setInterval(() => { if (existsSync(stopFile)) shutdown(0); }, 1000);
  for (let attempt = 0; ; attempt++) {
    try { await check(); break; }
    catch (error) {
      if (attempt >= 120) throw error;
      await delay(1000);
    }
  }
} catch (error) {
  console.error(error.message);
  shutdown(1);
}
