import type { AppState, E2EEnvelope, GroupChat, PersonalChat } from "../lib/types";

export type MessageAlert = { quiet?: boolean; key: string; id: string; at: number; name: string; path: string; preview: string; photo?: string; webPath?: string };
type Entry = {id: string; createdAt: number; authorId?: string; deleted?: boolean; system?: boolean; call?: unknown;
  text?: string; attachments?: {mime:string}[]; e2e?: unknown; viewOnce?: boolean; authorName?: string; audience?: string};

function preview(m: Pick<Entry, "text" | "attachments" | "viewOnce" | "e2e">) {
  if (m.viewOnce) return "View-once media";
  if (m.e2e) return "New message";
  const body = m.text?.replace(/\s+/g, " ").trim();
  if (body) return body.length > 150 ? body.slice(0,147) + "…" : body;
  const media = m.attachments?.[0]?.mime?.split("/")[0];
  return media === "audio" ? "Voice message" : media === "image" ? "Photo" : media === "video" ? "Video" : media ? "Attachment" : "New message";
}

// Decrypt only at display time. Never put plaintext into the remote push payload.
export function bannerPreview(
  notice: MessageAlert, chats: PersonalChat[] | null, groups: GroupChat[],
  open: (id: string, envelope: E2EEnvelope) => {text:string; files:{mime:string}[]} | null,
) {
  const thread = notice.key.startsWith("pm:") ? chats?.find(c => "pm:"+c.id === notice.key)
    : notice.key.startsWith("group:") ? groups.find(g => "group:"+g.id === notice.key) : undefined;
  const m = thread?.messages.at(-1);
  if (!m || m.id !== notice.id || !m.e2e || m.viewOnce || m.deleted ||
      (m.expiresAt != null && m.expiresAt <= Date.now())) return notice.preview;
  const body = open(m.id, m.e2e);
  if (!body) return notice.preview;
  const sender = "authorName" in m && m.authorName ? m.authorName + ": " : "";
  return sender + preview({text:body.text, attachments:body.files});
}

export function incomingMessages(state: AppState, chats: PersonalChat[], groups: GroupChat[]) {
  const prefs = new Map(("chatPrefs" in state ? state.chatPrefs?.chats : undefined)?.map(p=>[p.kind+":"+p.id,p]));
  const latest = new Map<string, MessageAlert>();
  function add(key: string, name: string, path: string, m: Entry, photo?: string, webPath?: string) {
    if (m.authorId === state.me.id || m.deleted || m.system || m.call || m.audience === "internal") return;
    const sender = key.startsWith("group:") && m.authorName ? m.authorName + ": " : "";
    const pref = prefs.get(key.startsWith("support:") ? "conv:support" : key);
    const quiet = pref?.archived || (pref?.mutedUntil ?? 0) > m.createdAt;
    latest.set(key, {...(quiet ? {quiet:true} : {}), key, name, path, id:m.id, at:m.createdAt, photo, webPath, preview:sender + preview(m)});
  }
  for (const pc of chats) {
    if (pc.blocked) continue;
    const m = pc.messages[pc.messages.length - 1];
    // Releases already use the marketplace notice and should only alert once.
    if (m && m.shopCard?.kind !== "released") add("pm:"+pc.id, pc.with.name, "/people/"+pc.id, m, pc.with.photo, "/inbox/customer?p="+encodeURIComponent(pc.with.id));
  }
  for (const g of groups) {
    const m = g.messages[g.messages.length - 1];
    if (m) add("group:"+g.id, g.name, "/people/group/"+g.id, m, g.photo, "/inbox/customer?g="+encodeURIComponent(g.id));
  }
  if (state.scope === "team") {
    const contacts = new Map(state.db.contacts.filter(c=>!c.blockedAt).map(c=>[c.id,c]));
    const names = new Map(state.db.conversations.map(c=>[c.id,contacts.get(c.contactId)]));
    for (const m of state.db.messages) {
      if (!m.conversationId || m.direction !== "in" || m.audience !== "customer" || m.disappeared) continue;
      const contact = names.get(m.conversationId);
      if (contact) add("conv:"+m.conversationId,contact.name,"/chat/"+m.conversationId,m,undefined,"/inbox/"+contact.type+"?c="+encodeURIComponent(m.conversationId));
    }
  } else {
    for (const m of state.messages) {
      if (m.direction === "out" && !m.disappeared) add("support:"+(m.requestId ?? ""),m.authorName,state.scope === "customer" ? "/shop/support" : "/portal/chat",m);
    }
  }
  return latest;
}

// Keep per-thread high water marks. Clearing a thread or reading another chat
// must neither replay an old notification nor suppress a new one.
export function alertTracker() {
  const seen = new Map<string,Pick<MessageAlert,"id"|"at">>();
  let initialized = false;
  return (messages: Map<string,MessageAlert>, currentPath: string) => {
    let next: MessageAlert | undefined;
    for (const [key, item] of messages) {
      const last = seen.get(key);
      if (last && (item.id === last.id || item.at < last.at)) continue;
      seen.set(key,{id:item.id,at:item.at});
      if (!item.quiet && initialized && item.path !== currentPath && (!next || item.at >= next.at)) next = item;
    }
    initialized = true;
    return next;
  };
}
