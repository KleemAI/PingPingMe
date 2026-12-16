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
  contacts: { id:string; name:string; phone:string; type:string; blockedAt?:number }[];
  conversations: {id:string; contactId:string}[];
};
type Choice = {id:string; name:string; subtitle:string; photo?:string} & (
  | { person: Person; chatId?:string }
  | { contactId:string; conversationId?:string; business:boolean }
);

export function contactChoices(chats: Direct[] | null, db?:Directory, found?:Person[] | null, query="", directory=false) {
  const choices: Choice[] = [];
  const term = query.trim().toLocaleLowerCase().replace(/^@/,"");
  const digits = term.replace(/\D/g,"");
  const seen = new Set<string>();
  function add(person:Person, chatId?:string) {
    if (seen.has(person.id) || person.blocked) return;
    seen.add(person.id);
    choices.push({id:"pm:"+person.id, name:person.name, photo:person.photo, person, chatId,
      subtitle:person.username ? "@"+person.username : person.hint || "Personal"});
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
    const conversations = new Map(db.conversations.map(c=>[c.contactId,c.id]));
    for (const c of db.contacts) {
      if (c.blockedAt || !(c.name.toLocaleLowerCase().includes(term) || (digits && c.phone.replace(/\D/g,"").includes(digits)))) continue;
      const business = c.type==="business";
      choices.push({id:"contact:"+c.id, contactId:c.id, name:c.name, business, conversationId:conversations.get(c.id),
        subtitle:[business?"Business":"Customer",c.phone].filter(Boolean).join(" · ")});
    }
  }
  return choices.sort((a,b)=>a.name.localeCompare(b.name));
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
