"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, CalendarDays, EllipsisVertical, MessageSquarePlus, Search, UserPlus, Users, UsersRound, X } from "lucide-react";
import { contactChoices, type PickerProps } from "@/mobile/src/shared/contactPicker";
import { Avatar } from "./ui";
import { Meetings } from "./calls/Meetings";
import { usePeopleSearch } from "@/lib/client/usePeopleSearch";

export function NewChatButton({onClick}:{onClick:()=>void}) {
  return <button type="button" title="New chat" aria-label="New chat" aria-haspopup="dialog" onClick={onClick}
    className="absolute right-4 bottom-5 z-10 grid size-14 place-items-center rounded-[18px] bg-[var(--accent-strong)] text-[var(--on-primary)] shadow-lg hover:brightness-95 focus-visible:outline-2">
    <MessageSquarePlus size={26} strokeWidth={2.4}/>
  </button>;
}

export function ContactPicker({close,chats,db,customerDirectory=false,openContact,newContact,support,group,community,more}:PickerProps & {
  group:()=>void; community:()=>void; more: ReactNode;
}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const [page,setPage]=useState<"list"|"search"|"event"|"more">("list");
  const [q,setQ]=useState("");
  const {found,searching,failed}=usePeopleSearch(q,customerDirectory,true);
  const people=contactChoices(chats,db,failed?null:found,q,customerDirectory);
  useEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    return ()=>el.close();
  },[]);
  function back(){if(page==="list")close();else {setQ("");setPage("list");}}
  const actions=[
    {label:"New group",Icon:Users,run:group},
    {label:"New contact",Icon:UserPlus,run:newContact??(()=>setPage("search"))},
    {label:"New community",Icon:UsersRound,run:community},
    {label:"New event",Icon:CalendarDays,run:()=>setPage("event")},
  ];
  return <dialog ref={dialog} aria-label="Select contact" onCancel={e=>{e.preventDefault();back()}}
    className="m-auto h-dvh max-h-dvh w-full max-w-full overflow-hidden bg-[var(--panel-solid)] text-[var(--text)] shadow-2xl backdrop:bg-black/50 sm:h-[min(720px,90dvh)] sm:max-w-md sm:rounded-3xl">
    <div className="flex h-full flex-col">
      <div className="flex min-h-18 shrink-0 items-center gap-2 border-b border-[var(--border)] px-3">
        <button aria-label="Back" onClick={back} className="grid size-11 place-items-center rounded-full hover:bg-[var(--hover)]"><ArrowLeft size={22}/></button>
        {page==="search"?<><input autoFocus aria-label="Search contacts" placeholder={db?"Name, number or @username":"Name or @username"} className="min-w-0 flex-1 outline-none" value={q} onChange={e=>setQ(e.target.value)}/>
          {q && <button aria-label="Clear search" className="p-3" onClick={()=>setQ("")}><X size={18}/></button>}</>:
          <div className="flex-1"><h2 className="text-lg font-semibold">{page==="list"?"Select contact":page==="event"?"New event":"More options"}</h2>
            {page==="list" && <p className="text-xs text-[var(--muted)]">{searching?"Loading…":failed?"Couldn’t load contacts":people.length+(people.length===1?" contact":" contacts")}</p>}</div>}
        {page==="list" && <>
          <button aria-label="Search contacts" className="p-3" onClick={()=>setPage("search")}><Search size={20}/></button>
          <button aria-label="More options" className="p-3" onClick={()=>setPage("more")}><EllipsisVertical size={20}/></button>
        </>}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2" key={page}>
        {page==="event"?<Meetings createInitially/>:page==="more"?<div className="grid gap-3 p-3">{more}</div>:<>
          {page==="list" && actions.map(({label,Icon,run})=><button key={label} onClick={run}
            className="flex min-h-16 w-full items-center gap-4 rounded-xl px-2 text-left font-semibold hover:bg-[var(--hover)]">
            <span className="grid size-10 place-items-center rounded-full bg-[var(--accent-soft)] text-[var(--accent-strong)]"><Icon size={21}/></span>{label}
          </button>)}
          <h3 className="px-2 py-4 text-sm font-medium text-[var(--muted)]">{q?"Search results":"Contacts on pingpingme"}</h3>
          {!q && support && <button className="flex min-h-16 w-full items-center gap-4 rounded-xl px-2 font-semibold hover:bg-[var(--hover)]" onClick={support}><Avatar name="pingpingme support" size={44}/>Chat with support</button>}
          {people.map(p=><button key={p.id} onClick={()=>openContact(p)} className="flex min-h-16 w-full items-center gap-4 rounded-xl px-2 text-left hover:bg-[var(--hover)]">
            <Avatar name={p.name} photo={p.photo} size={44}/>
            <span className="min-w-0"><strong className="block truncate font-semibold">{p.name}</strong><span className="block truncate text-sm text-[var(--muted)]">{p.subtitle}</span></span>
          </button>)}
          {!people.length && <p className="p-3 text-sm text-[var(--muted)]">{searching?"Loading contacts…":failed?"Couldn’t load contacts. Reopen to retry.":q || customerDirectory?"No contacts found":"Search for someone by @username."}</p>}
        </>}
      </div>
    </div>
  </dialog>;
}
