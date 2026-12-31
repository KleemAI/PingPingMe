import "dotenv/config";
import { accessSync, constants, createWriteStream, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Also save everything printed to backend/logs/backend.log (handy for troubleshooting). */
function logToFile() {
  try {
    const dir = join(__dirname, "..", "logs");
    mkdirSync(dir, { recursive: true });
    const file = createWriteStream(join(dir, "backend.log"), { flags: "a" });
    file.write(`\n===== start ${new Date().toISOString()} =====\n`);
    const strip = (c: unknown) => String(c).replace(/\x1b\[[0-9;]*m/g, "");
    for (const stream of [process.stdout, process.stderr]) {
      const write = stream.write.bind(stream) as (...a: unknown[]) => boolean;
      stream.write = ((chunk: unknown, ...rest: unknown[]) => { file.write(strip(chunk)); return write(chunk, ...rest); }) as typeof stream.write;
    }
    process.on("uncaughtException", (e) => { file.write(`uncaughtException: ${e?.stack ?? e}\n`); });
  } catch { /* logging must never stop the API */ }
}
logToFile();
import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import {observeAds} from "./advertising/operations";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { json, type NextFunction, type Request, type Response } from "express";
import { AppModule } from "./app.module";
import { faceCameraEnabled } from "./p2p/face-simulation";
import { env } from "./config/env";
import { clientIp } from "./security/client-ip";
import { LIMITS } from "./security/limits";
import { RateLimiter } from "./security/rate-limiter.service";
import { RedisService } from "./redis/redis.service";
import { RedisIoAdapter } from "./realtime/redis-io.adapter";

/**
 * The web app calls /api/v1/…; the mobile app (and older builds) call /api/…
 * Map the old paths so both work against this server.
 */
const LEGACY: [RegExp, string][] = [
  [/^\/api\/upload(?=$|\?)/, "/api/v1/files"],
  [/^\/api\/export\/orders(?=$|\?)/, "/api/v1/export/orders.csv"],
  [/^\/api\/(?!v1\/)/, "/api/v1/"],
];

async function bootstrap() {
  if (env.isProd && env.emailVerification && !env.codeMailReady) {
    throw new Error("Email verification requires a configured mail provider");
  }
  if (env.isProd && process.env.P2P_SELLER_REVIEW === "true") {
    if (!faceCameraEnabled()) throw new Error("Unsafe or incomplete seller review configuration");
    const vendor = join(__dirname, "..", "public", "p2p-camera", "vendor");
    for (const name of ["face_landmarker.task", "vision_bundle.mjs", "wasm/vision_wasm_internal.wasm",
      "wasm/vision_wasm_internal.js", "wasm/vision_wasm_nosimd_internal.js", "wasm/vision_wasm_nosimd_internal.wasm"]) {
      accessSync(join(vendor, name), constants.R_OK);
    }
  }
  const cert = process.env.API_TLS_CERT;
  const key = process.env.API_TLS_KEY;
  if (!!cert !== !!key) throw new Error("Provide both API_TLS_CERT and API_TLS_KEY");
  const httpsOptions = cert && key ? { cert: readFileSync(cert), key: readFileSync(key) } : undefined;
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: false, httpsOptions, rawBody: true });
  app.use((req: Request, _res: Response, next: NextFunction) => {
    if (/^\/api\/(?:v1\/)?(?:auth|p2p|advertising)(?:\/|$)/i.test(req.path)) _res.setHeader("Cache-Control", "no-store");
    for (const [re, to] of LEGACY) if (re.test(req.url)) { req.url = req.url.replace(re, to); break; }
    next();
  });
  app.use("/api/v1/advertising",observeAds);
  // every call counts against its IP address (stops one machine flooding the API)
  const limiter = app.get(RateLimiter);
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method === "OPTIONS" || !req.url.startsWith("/api/") || req.url.startsWith("/api/v1/health")) return next();
    limiter.hit(`ip:${clientIp(req)}`, LIMITS.ipRequests).then((retry) => {
      if (!retry) return next();
      res.setHeader("Retry-After", String(Math.ceil(retry / 1000)));
      res.status(429).json({ error: "Too many requests from your network — please slow down and try again in a minute.", statusCode: 429 });
    }, () => next()); // (hit() never fails — Redis trouble falls back to memory — but a limit must never block the API)
  });
  app.setGlobalPrefix("api/v1");
  if (faceCameraEnabled()) {
    const web = process.env.P2P_REVIEW_WEB_ORIGIN;
    if (web && (!web.startsWith("https://") || new URL(web).origin !== web)) throw new Error("Invalid review web origin");
    const parents = env.isProd ? "'self'" + (web ? " " + web : "") :
      "'self' http://localhost:* http://127.0.0.1:* https://localhost:* https://127.0.0.1:*";
    app.useStaticAssets(join(__dirname, "..", "public", "p2p-camera"), {
      prefix: "/p2p-camera/",
      setHeaders: (res) => {
        res.setHeader("Cache-Control", "no-cache");
        res.setHeader("Referrer-Policy", "no-referrer");
        res.setHeader("Permissions-Policy", "microphone=(), camera=(self)");
        res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; font-src 'self'; connect-src 'self'; media-src blob:; frame-ancestors " + parents);
      },
    });
  }
  // Office files: a spreadsheet can be a few MB of JSON, sent as a JSON string (escaped, so bigger again);
  // the cap per file is in office.service.ts
  app.use("/api/v1/office", json({ limit: "12mb" }));
  app.useBodyParser("json", { limit: "1mb" });
  // the Office editor pages the apps show (built from office-editor/ into public/office)
  // no-cache: the browser / phone asks every time (a quick "not changed" when it's the same), so a new editor shows at once
  app.useStaticAssets(join(__dirname, "..", "public", "office"), {
    prefix: "/office-editor/",
    etag: true,
    lastModified: true,
    setHeaders: (res, path) => {
      res.setHeader("Cache-Control", "no-cache");
      // Sandboxed note editors have an opaque origin. Only public fonts are shared.
      if (path.endsWith(".woff2")) res.setHeader("Access-Control-Allow-Origin", "*");
    },
  });
  app.disable("x-powered-by");
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    next();
  });
  app.enableCors({ origin: (origin: string | undefined, cb: (e: Error | null, ok?: boolean) => void) => cb(null, env.allowOrigin(origin)), credentials: true });
  app.enableShutdownHooks();
  // several API servers: live updates go through Redis to the sockets on every server
  const redis = app.get(RedisService);
  if (redis.client) app.useWebSocketAdapter(new RedisIoAdapter(app, redis.client, redis.prefix));
  // Let the local Next proxy retire idle sockets before our HTTPS listener
  // closes them. Answering a ringing call often reuses an idle connection.
  if (process.env.NODE_ENV === "development" && process.env.API_HOST === "127.0.0.1") {
    app.getHttpServer().keepAliveTimeout = 30_000;
  }
  await app.listen(env.port, process.env.API_HOST || process.env.BIND_HOST || "0.0.0.0");
  Logger.log(`API ready → ${httpsOptions ? "https" : "http"}://localhost:${env.port}/api/v1   (Socket.IO on the same port)`, "Bootstrap");
}

bootstrap().catch((e) => {
  Logger.error(e?.message ?? e, "Bootstrap");
  process.exit(1);
});
