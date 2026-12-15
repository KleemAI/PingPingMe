type Log = { media: "audio" | "video"; durationMs: number; outcome: string };
type Thread = { id: string; messages: { call?: Log; deleted?: boolean; createdAt: number }[] };
type Contact = Thread & { with: { id: string; name: string }; blocked?: boolean };
type Group = Thread & { name: string; announcement?: boolean; canSend: boolean };

export function callDirectory(chats: Contact[] | null, groups: Group[]) {
  const peers = [
    ...(chats ?? []).filter(chat => !chat.blocked).map(chat => ({
      id: chat.id, name: chat.with.name, messages: chat.messages,
      target: { type: "personal" as const, userId: chat.with.id },
    })),
    ...groups.filter(group => !group.announcement && group.canSend).map(group => ({
      id: group.id, name: group.name, messages: group.messages,
      target: { type: "group" as const, groupId: group.id },
    })),
  ];
  return peers.map(({ messages, ...peer }) => {
    const last = messages.findLast(m => m.call && !m.deleted);
    const call = last?.call;
    const status = call?.outcome === "completed" ? Math.floor(call.durationMs / 60000) + ":" +
      String(Math.floor(call.durationMs / 1000) % 60).padStart(2, "0") : call?.outcome.replaceAll("_", " ");
    return { ...peer, at: last?.createdAt ?? 0,
      subtitle: call ? (call.media === "video" ? "Video" : "Voice") + " · " + status : "Start a call" };
  }).sort((a, b) => b.at - a.at || a.name.localeCompare(b.name));
}
