import type { Person } from "../lib/types";

export async function loadDirectory(fetchPage: (offset:number) => Promise<Response>, signal:AbortSignal) {
  const people:Person[] = [];
  let offset = 0;
  while (!signal.aborted) {
    const response = await fetchPage(offset);
    if (!response.ok) throw new Error("Directory unavailable");
    const page = await response.json();
    people.push(...page.people);
    if (page.nextOffset == null) break;
    if (!Number.isInteger(page.nextOffset) || page.nextOffset <= offset) throw new Error("Invalid directory page");
    offset = page.nextOffset;
  }
  return people;
}

type Direct = { id: string; with: Person; blocked?: boolean };
type Directory = {
  customers?: { id:string; name:string; username?:string; active:boolean; contactId?:string }[];
  directOnly?:boolean;
  contacts: { id:string; name:string; phone:string; type:string; blockedAt?:number }[];
  conversations: {id:string; contactId:string}[];
};
type Choice = {id:string; name:string; subtitle:string; photo?:string} & (
  | { person: Person; chatId?:string }
  | { contactId:string; conversationId?:string; business:boolean }
);

// Shared support threads must never be used as a fallback for a direct message.
export function teamInbox(scope:string, filter:string, search:string, searchType:string) {
  const teamCategory = scope === "business" || scope === "customer";
  if (search.trim()) return searchType === "business" || (searchType === "all" && teamCategory);
  return teamCategory || (scope === "all" && filter !== "all" && filter !== "unread");
}

export function contactChoices(chats: Direct[] | null, db?:Directory, found?:Person[] | null, query="", directory=false) {
  const choices: Choice[] = [];
  const term = query.trim().toLocaleLowerCase().replace(/^@/,"");
  const digits = /^[+()\d .-]+$/.test(term) ? term.replace(/\D/g,"") : "";
  const seen = new Set<string>();
  function add(person:Person, chatId?:string) {
    if (seen.has(person.id) || person.blocked) return;
    seen.add(person.id);
    choices.push({id:"pm:"+person.id, name:person.name, photo:person.photo, person, chatId,
      subtitle:person.shopOnly ? "Seller · Shop menu" : person.username ? "@"+person.username : person.hint || "Personal"});
  }
  const eligible = directory && found ? new Set(found.map(p=>p.id)) : null;
  const matches = (p:Person) => !term || [p.name,p.username,p.hint].some(v=>v?.toLocaleLowerCase().includes(term));
  for (const chat of chats ?? []) {
    const p = chat.with;
    if (chat.blocked || p.blocked) {seen.add(p.id);continue;}
    if ((!eligible || eligible.has(p.id)) && matches(p)) add(p,chat.id);
  }
  for (const p of found ?? []) if (!directory || matches(p)) add(p);
  if (db) {
    const accounts = new Map(db.customers?.filter(u=>u.active && u.contactId).map(u=>[u.contactId,u]));
    const existing = new Map(chats?.map(c=>[c.with.id,c]));
    const conversations = new Map(db.conversations.map(c=>[c.contactId,c.id]));
    for (const c of db.contacts) {
      if (c.blockedAt || !(c.name.toLocaleLowerCase().includes(term) || (digits && c.phone.replace(/\D/g,"").includes(digits)))) continue;
      const user = accounts.get(c.id);
      if (user) {
        const chat = existing.get(user.id);
        add(chat?.with ?? {id:user.id,name:user.name,username:user.username,role:"customer"}, chat?.id);
        continue;
      }
      if (db.directOnly) continue;
      const business = c.type==="business";
      choices.push({id:"contact:"+c.id, contactId:c.id, name:c.name, business, conversationId:conversations.get(c.id),
        subtitle:[business?"Business":"Customer",c.phone].filter(Boolean).join(" · ")});
    }
  }
  return choices.sort((a,b)=>a.name.localeCompare(b.name));
}

// Match phone numbers from contacts already visible to the viewer. Reuse the
// account result from the server if it exists, even when the names differ.
export function directSearch(chats:Direct[] | null, db:Directory, text:string,
  hits: readonly { type:string; id:string; target:Record<string,string> }[] | null) {
  const seen = new Set((hits ?? []).flatMap(h =>
    h.type === "person" || (h.type === "personal" && !h.id.startsWith("m:")) ? [h.target.userId] : []));
  return contactChoices(chats, {...db,directOnly:true}, null, text).flatMap(entry => {
    if (!("person" in entry) || seen.has(entry.person.id)) return [];
    const p = entry.person;
    const target:Record<string,string> = {kind:"person",userId:p.id,name:p.name,role:p.role};
    if (entry.chatId) Object.assign(target,{kind:"pm",chatId:entry.chatId});
    return [{type:entry.chatId ? "personal" as const : "person" as const, score:1,
      id:entry.chatId ?? p.id, title:p.name, subtitle:entry.subtitle, target}];
  });
}

export type PickerProps = {
  close:()=>void;
  chats:Direct[] | null;
  db?:Directory;
  openContact:(choice:Choice)=>void;
  newContact?:()=>void;
  customerDirectory?:boolean;
  support?:()=>void;
};
