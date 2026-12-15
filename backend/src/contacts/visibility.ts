import type { EntityManager } from "typeorm";
import { notFound } from "../common/errors";
import type { Tx } from "../database/unit-of-work.service";
import type { Payload } from "../common/util";

// A private contact and their linked records belong to their creator and explicitly assigned agents.
export const restrictedContacts = `SELECT c.id FROM contacts c WHERE c.private_owner_id IS NOT NULL AND c.private_owner_id <> $1
  AND NOT EXISTS (SELECT 1 FROM conversations v WHERE v.contact_id = c.id AND v.assignee_id = $1)`;

export async function restrictedIds(em: EntityManager, userId: string) {
  const rows: { id: string }[] = await em.query(`WITH private_contacts AS (${restrictedContacts}),
    private_threads AS (SELECT id FROM conversations WHERE contact_id IN (SELECT id FROM private_contacts)),
    private_requests AS (SELECT id FROM requests WHERE contact_id IN (SELECT id FROM private_contacts))
    SELECT id FROM private_contacts
    UNION ALL SELECT id FROM private_threads
    UNION ALL SELECT id FROM private_requests
    UNION ALL SELECT id FROM users WHERE contact_id IN (SELECT id FROM private_contacts)
    UNION ALL SELECT id FROM orders WHERE contact_id IN (SELECT id FROM private_contacts)
    UNION ALL SELECT id FROM mediation_cases WHERE contact_id IN (SELECT id FROM private_contacts)
    UNION ALL SELECT id FROM quotes WHERE request_id IN (SELECT id FROM private_requests)`, [userId]);
  return new Set(rows.map(r => r.id));
}

export async function checkContactAccess(tx: Tx, type: string, p: Payload) {
  if (/^(pm|group|community|todo|p2p|username|profile)\./.test(type)) return;
  const ids = Object.entries(p).filter(([key,v]) => typeof v === "string" && /^(id|.*Id|replyTo)$/.test(key)).map(([,v]) => v as string);
  if (!ids.length) return;
  const hidden = await restrictedIds(tx.em,tx.user.id);
  if (!hidden.size) return;
  if (ids.some(id => hidden.has(id))) throw notFound("Record");
  const msg = await tx.em.query(`SELECT 1 FROM messages WHERE id = ANY($1::text[]) AND (conversation_id = ANY($2::text[]) OR request_id = ANY($2::text[])) LIMIT 1`, [ids, [...hidden]]);
  if (msg.length) throw notFound("Message");
}
