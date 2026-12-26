type Log = { callId: string; media: "audio" | "video"; durationMs: number; outcome: string };
type Thread = { id: string; messages: { authorId: string; call?: Log; deleted?: boolean; createdAt: number }[] };
type Contact = Thread & { with: { id: string; name: string; photo?: string }; blocked?: boolean; tasksOnly?: boolean };
type Group = Thread & { name: string; photo?: string; announcement?: boolean; canSend: boolean };

export function callDeletion(items: readonly { call?: unknown }[]) {
  const count = items.filter(item => item.call).length;
  if (!count) return null;
  const mixed = count !== items.length;
  return {
    title: mixed ? `Delete ${items.length} items?` : count === 1 ? "Delete call entry?" : `Delete ${count} call entries?`,
    description: mixed
      ? "Only you will lose these messages and call entries. The calls will also disappear from your Calls list."
      : "This removes the selected history from your chat and Calls list only. Other participants keep their copies.",
  };
}

export function callConfirmation(media: Log["media"], name: string, group: boolean, photo?: string) {
  const kind = media === "video" ? "video" : "voice";
  return {
    call: { media, group, photo },
    title: name,
    message: group ? `Group ${kind} call` : media === "video" ? "Video call" : "Voice call",
    ok: "Call",
    cancel: "Cancel",
  };
}

export const callTabs = ["All", "Incoming", "Outgoing", "Missed", "Contacts"] as const;
export type CallTab = typeof callTabs[number];

export function callDirectory(chats: Contact[] | null, groups: Group[], meId?: string, tab: CallTab = "Contacts") {
  const peers = [
    ...(chats ?? []).filter(chat => !chat.blocked && !chat.tasksOnly).map(chat => ({
      id: chat.id, name: chat.with.name, photo: chat.with.photo, messages: chat.messages,
      target: { type: "personal" as const, userId: chat.with.id },
    })),
    ...groups.filter(group => !group.announcement && group.canSend).map(group => ({
      id: group.id, name: group.name, photo: group.photo, messages: group.messages,
      target: { type: "group" as const, groupId: group.id },
    })),
  ];
  if (tab !== "Contacts") {
    if (!meId) return [];
    return peers.flatMap(({messages, ...peer}) => messages.flatMap(message => {
      const call = message.call;
      if (!call || message.deleted) return [];
      const direction = message.authorId === meId ? "Outgoing" : "Incoming";
      const missed = direction === "Incoming" && ["cancelled", "no_answer", "missed", "declined", "busy"].includes(call.outcome);
      if (tab === "Missed" ? !missed : tab !== "All" && direction !== tab) return [];
      const seconds = Math.max(0, Math.floor(call.durationMs / 1000));
      const status = call.outcome === "completed"
        ? Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0")
        : missed ? "Missed" : ["missed", "no_answer"].includes(call.outcome) ? "No answer"
        : call.outcome.charAt(0).toUpperCase() + call.outcome.slice(1);
      return [{ ...peer, key: call.callId, media:call.media, direction, missed, at: message.createdAt,
        subtitle: direction + " · " + (call.media === "video" ? "Video" : "Voice") + " · " + status }];
    })).sort((a,b) => b.at - a.at);
  }
  return peers.map(({ messages, ...peer }) => {
    const last = messages.findLast(m => m.call && !m.deleted);
    const call = last?.call;
    const status = call?.outcome === "completed" ? Math.floor(call.durationMs / 60000) + ":" +
      String(Math.floor(call.durationMs / 1000) % 60).padStart(2, "0") : call?.outcome.replaceAll("_", " ");
    return { ...peer, key: peer.target.type + peer.id, media:undefined, direction: "", missed: false, at: last?.createdAt ?? 0,
      subtitle: call ? (call.media === "video" ? "Video" : "Voice") + " · " + status : "Start a call" };
  }).sort((a, b) => b.at - a.at || a.name.localeCompare(b.name));
}

const time = new Intl.DateTimeFormat(undefined, {hour:"numeric", minute:"2-digit"});
const calendar = new Intl.DateTimeFormat(undefined, {day:"numeric", month:"short", year:"numeric"});

export function callRows(rows: ReturnType<typeof callDirectory>, query: string, now = new Date()) {
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const term = query.trim().toLocaleLowerCase();
  let previous = "";
  return rows.filter(row => row.name.toLocaleLowerCase().includes(term)).map(row => {
    const date = new Date(row.at);
    const day = date.toDateString();
    const heading = !row.direction || previous === day ? "" : day === now.toDateString() ? "Today"
      : day === yesterday.toDateString() ? "Yesterday" : calendar.format(date);
    previous = day;
    return {...row, heading, time: row.direction ? time.format(date) : "",
      detail: !row.direction ? row.target.type === "group" ? "Group" : "Personal" : row.subtitle};
  });
}
