import type { CustomerState, PersonalChat, GroupChat } from "../lib/types";
import type { ChatRef } from "./chatList";

export const moreFilters = ["Open", "Mine", "Blocked"] as const;

// Only classify chats the account can already see. No team inbox or agent IDs are needed.
export function customerFilters(cs: CustomerState | null, chats: PersonalChat[] | null, groups: GroupChat[], failed: Set<string>) {
  const flags = new Map<string,Set<string>>();
  for (const chat of chats ?? []) {
    const last = chat.messages.slice().reverse().find(m=>!m.deleted && !m.call);
    // An account role does not establish a business relationship with this viewer.
    const tags = new Set(["Personal"]);
    if (chat.blocked) tags.add("Blocked");
    else {
      tags.add("Open");
      if (last && last.authorId===cs?.me.id) tags.add("Unanswered");
      if (cs && chat.messages.some(m=>m.authorId===cs.me.id && !m.deleted)) tags.add("Mine");
    }
    if (failed.has("pm:"+chat.with.id)) tags.add("Failed sends");
    flags.set("pm:"+chat.id,tags);
  }
  for(const group of groups) {
    const tags=new Set(["Groups"]);
    if(group.announcement) tags.add("Communities");
    if(cs && group.messages.some(m=>m.authorId===cs.me.id && !m.system && !m.deleted)) tags.add("Mine");
    if(failed.has("group:"+group.id)) tags.add("Failed sends");
    flags.set("group:"+group.id,tags);
  }
  if(cs) {
    const tags=new Set(["Support"]);
    const info=cs.supportFilter;
    const last=cs.messages.slice().reverse().find(m=>!m.deleted && !m.disappeared);
    if(cs.messages.some(m=>m.direction==="in" && !m.deleted && !m.disappeared)) tags.add("Mine");
    if(info?.status==="resolved") tags.add("Resolved");
    else {
      if(info?.status==="open") tags.add("Open");
      if(info && !info.assigned) tags.add("Unassigned");
      if(last?.direction==="in") tags.add("Unanswered");
      if(info?.status==="waiting_customer") tags.add("Waiting on customer");
      if(info?.status==="waiting_reseller") tags.add("Waiting on reseller");
    }
    if(failed.has("chat")) tags.add("Failed sends");
    flags.set("conv:support",tags);
  }
  return (ref:ChatRef, name:string) => flags.get(ref.kind+":"+ref.id)?.has(name) ?? false;
}
