import type { Contact, ContactType, Conversation, User } from "./types";
import { fuzzyScore } from "./fuzzy";
import { matchesChatUsername } from "./username";

/** Inbox search: names, emails and companies by text; phone numbers by digits ("98765 43210" finds "+919876543210"). */
export function searchTerm(q: string) {
  const text = q.trim().toLowerCase();
  const digits = text.replace(/\D/g, "");
  return { text, digits: /^[+()\d .-]+$/.test(text) && digits.length >= 3 ? digits : "" };
}
export type Term = ReturnType<typeof searchTerm>;

export function matches(t: Term, f: { name?: string; phone?: string; email?: string | null; company?: string }) {
  if (!t.text) return true;
  if (f.email?.toLowerCase().includes(t.text)) return true;
  // names and companies forgive small typos ("rixt" → Rixit)
  if (t.text.replace(/[\d\s+()-]/g, "").length >= 2 && Math.max(fuzzyScore(t.text, f.name), fuzzyScore(t.text, f.company)) >= 0.55) return true;
  return !!t.digits && !!f.phone && f.phone.replace(/\D/g, "").includes(t.digits);
}

/** Active app customers keyed by the contact that owns their inbox threads. */
export function indexCustomerAccounts(customers: User[] = []) {
  return new Map(customers.flatMap((user) => user.active && user.contactId ? [[user.contactId, user] as const] : []));
}

/** Someone found by the search who has no chat yet: a contact (→ conv.start) or an app customer (→ customer.chat). */
export type NewChat = { key: string; name: string; sub: string; contactId?: string; userId?: string; app: boolean };

export function newChatCandidates(
  db: { contacts: Contact[]; conversations: Conversation[]; customers?: User[] },
  kind: ContactType,
  t: Term,
  limit = 8,
): NewChat[] {
  if (!t.text) return [];
  const withChat = new Set(db.conversations.map((c) => c.contactId));
  const accounts: NewChat[] = [];
  if (kind === "customer") {
    accounts.push(...(db.customers ?? [])
      .filter((user) => user.active && (!user.contactId || !withChat.has(user.contactId)) && (matchesChatUsername(t.text, user.username) || matches(t, {name:user.name})))
      .slice(0, limit)
      .map((user) => ({ key: user.id, name: user.name, sub: `@${user.username} · app`, userId: user.id, app: true })));
  }

  const appByContact = indexCustomerAccounts(db.customers);
  const out: NewChat[] = accounts;
  for (const ct of db.contacts) {
    if (ct.blockedAt || ct.type !== kind || withChat.has(ct.id) || !matches(t, { name: ct.name, phone: ct.phone, email: ct.email })) continue;
    const app = appByContact.has(ct.id);
    if (app && accounts.some(a => a.userId === appByContact.get(ct.id)?.id)) continue;
    out.push({ key: ct.id, name: ct.name, sub: [ct.phone, ct.email, app ? "app" : ""].filter(Boolean).join(" · "), contactId: ct.id, app });
  }
  return out.slice(0, limit);
}

export const validPhone = (phone: string) => /^\+?[1-9][0-9 ()-]*$/.test(phone.trim()) && /^[1-9]\d{7,14}$/.test(phone.replace(/\D/g, ""));
