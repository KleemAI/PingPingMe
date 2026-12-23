import { randomInt, randomUUID } from "node:crypto";
import type { EntityManager } from "typeorm";
import type { P2PState, User } from "../common/contract";
import { badRequest, conflict, forbidden } from "../common/errors";
import type { Payload } from "../common/util";
import type { Tx } from "../database/unit-of-work.service";
import { eligible, faceCameraEnabled, requirePendingAd } from "./face-simulation";

// Use server time for new uploads. The admin's review and mail delivery may take longer.
export const recentPass = "started_at > now() - interval '30 minutes'";

// These are client-reported practice results. They never grant KYC or selling rights.
export async function readCameraCheck(em: EntityManager, user: User): Promise<P2PState["faceCamera"]> {
  if (!faceCameraEnabled() || !eligible(user)) return;
  const [row] = await em.query(`SELECT CASE WHEN result='passed' AND NOT coalesce(${recentPass},false) THEN 'ready' ELSE result END AS result
    FROM p2p_test_camera_checks WHERE user_id = $1`, [user.id]);
  return row?.result ?? "ready";
}

async function reviewInProgress(tx: Tx) {
  const [row] = await tx.em.query("SELECT 1 FROM p2p_seller_reviews WHERE seller_id=$1 AND status IN ('pending','email_pending')", [tx.user.id]);
  return !!row;
}

export async function cameraCheck(tx: Tx, payload: Payload) {
  if (!faceCameraEnabled() || !eligible(tx.user)) throw forbidden("Camera check is unavailable");
  const id = await requirePendingAd(tx);
  const { step, attempt, result } = payload;
  const size = Object.keys(payload).length;
  if (step === "reset" && size === 1) {
    if (await reviewInProgress(tx)) throw conflict("Your documents are already under review");
    await tx.em.query("DELETE FROM p2p_test_camera_checks WHERE user_id = $1", [id]);
    return "ready";
  }
  if (step === "begin" && size === 1) {
    if (await reviewInProgress(tx)) throw conflict("Your documents are already under review");
    const challenge = (randomInt(2) ? "left-" : "right-") + randomUUID();
    const rows = await tx.em.query(`INSERT INTO p2p_test_camera_checks (user_id, attempt, started_at)
      VALUES ($1, $2, now()) ON CONFLICT (user_id) DO UPDATE SET attempt = excluded.attempt, started_at = now(), result = 'ready'
      WHERE p2p_test_camera_checks.result <> 'passed' OR NOT coalesce(p2p_test_camera_checks.${recentPass},false) RETURNING attempt`, [id, challenge]);
    if (!rows.length) throw conflict("This check is already complete. Refresh My Products.");
    return challenge;
  }
  if (step !== "finish" || size !== 3 || typeof attempt !== "string" || attempt.length > 48 ||
      !["passed", "motion", "no_face", "multiple"].includes(result)) {
    throw badRequest("Invalid camera result");
  }
  // Consume this seller's latest attempt once. No images or face measurements leave the device.
  const rows = await tx.em.query(`UPDATE p2p_test_camera_checks SET result = $3, attempt = NULL,
    started_at = CASE WHEN $3 = 'passed' THEN started_at END
    WHERE user_id = $1 AND attempt = $2 AND started_at > now() - interval '2 minutes'
    AND (started_at < now() - interval '1 second' OR $3 <> 'passed') RETURNING result`, [id, attempt, result]);
  if (!rows[0]?.length) throw conflict("This check expired or restarted on another device. Try again.");
  return result;
}
