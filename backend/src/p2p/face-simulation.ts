import type { EntityManager } from "typeorm";
import type { P2PState, User } from "../common/contract";
import { badRequest, conflict, forbidden } from "../common/errors";
import type { Payload } from "../common/util";
import { env } from "../config/env";
import { P2PAdEntity, UserEntity } from "../database/entities";
import type { Tx } from "../database/unit-of-work.service";

const loopback = ["127.0.0.1", "localhost", "[::1]"];

// Simulation remains strictly local. A remote test database may only use the camera flow.
function localTest() {
  if (!["development", "test"].includes(env.nodeEnv) || !env.databaseUrl) return false;
  return loopback.includes(process.env.API_HOST ?? "") && loopback.includes(new URL(env.databaseUrl).hostname);
}

function neonCameraTest() {
  const target = process.env.P2P_NEON_TEST_TARGET;
  if (!target || env.nodeEnv !== "development" || !loopback.includes(process.env.API_HOST ?? "")) return false;
  if (!env.databaseUrl || !env.dbSsl || env.dbSync || env.allowReset || env.seedDemo) return false;
  const db = new URL(env.databaseUrl);
  return db.hostname.endsWith(".neon.tech") && db.host + db.pathname === target;
}

export function faceCameraEnabled() {
  // The release workflow is explicit and independent of both local test switches.
  if (env.isProd) {
    return process.env.P2P_SELLER_REVIEW === "true" && !!env.databaseUrl && env.dbSsl &&
      !env.dbSync && !env.allowReset && !env.seedDemo && env.cookieSecure &&
      process.env.P2P_SIMULATE_FACE !== "true" && !!process.env.P2P_REVIEW_KEY_FILE;
  }
  return process.env.P2P_FACE_CAMERA === "true" && (localTest() || neonCameraTest());
}

export function faceSimulationEnabled() {
  return process.env.P2P_FACE_CAMERA !== "true" && process.env.P2P_SIMULATE_FACE === "true" && localTest();
}

export async function prepareFaceSimulation(em: EntityManager) {
  if (faceCameraEnabled()) {
    await em.query(`CREATE TABLE IF NOT EXISTS p2p_test_camera_checks (
      user_id varchar(40) PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      result text NOT NULL DEFAULT 'ready' CHECK (result IN ('ready', 'passed', 'no_face', 'multiple', 'motion')),
      attempt text, started_at timestamptz
    )`);
  }
  if (!faceSimulationEnabled()) return;
  await em.query(`CREATE TABLE IF NOT EXISTS p2p_test_face_checks (
    user_id varchar(40) PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    result text NOT NULL CHECK (result IN ('failed', 'passed'))
  )`);
}

export function eligible(user: Pick<User, "role" | "verified">) {
  return (user.role === "customer" || user.role === "reseller") && !user.verified;
}

export async function readFaceSimulation(em: EntityManager, user: User): Promise<P2PState["faceSimulation"]> {
  if (!faceSimulationEnabled() || !eligible(user)) return;
  const [row] = await em.query("SELECT result FROM p2p_test_face_checks WHERE user_id = $1", [user.id]);
  return row?.result ?? "ready";
}

export async function requirePendingAd(tx: Tx) {
  const id = tx.user.id;
  const seller = await tx.em.findOneBy(UserEntity, { id, active: true, verified: false });
  if (!seller || !(await tx.em.existsBy(P2PAdEntity, { merchantId: id, side: "sell", online: true }))) {
    throw conflict("Save a product for sale before starting the face check");
  }
  tx.onlyUsers(id);
  return id;
}

export async function simulateFace(tx: Tx, payload: Payload) {
  if (!faceSimulationEnabled() || !eligible(tx.user)) throw forbidden("Face simulation is unavailable");
  const { scenario } = payload;
  if (Object.keys(payload).length !== 1 || !["live", "photo", "reset"].includes(scenario)) {
    throw badRequest("Choose a test scenario");
  }
  const id = await requirePendingAd(tx);
  if (scenario === "reset") {
    await tx.em.query("DELETE FROM p2p_test_face_checks WHERE user_id = $1", [id]);
    return "ready";
  }
  const result = scenario === "live" ? "passed" : "failed";
  // A stale tab cannot overwrite a completed check. Reset explicitly to replay.
  const rows = await tx.em.query(`INSERT INTO p2p_test_face_checks (user_id, result)
    VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET result = excluded.result
    WHERE p2p_test_face_checks.result <> 'passed' RETURNING result`, [id, result]);
  if (!rows.length) throw conflict("Face check already passed. Reopen My Products to see the result.");
  return result;
}
