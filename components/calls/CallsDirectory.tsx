"use client";

import { Meetings } from "@/components/calls/Meetings";
import Link from "next/link";
import { ArrowDownLeft, ArrowUpRight, Search, Link2, PhoneMissed, Users } from "lucide-react";
import { useStore } from "@/lib/client/store";
import { useMemo, useState } from "react";
import { usePersonalChats } from "@/components/People";
import { Avatar } from "@/components/ui";
import { CallHeaderButtons } from "@/components/calls/CallButtons";
import { callDirectory, callRows, callTabs, type CallTab } from "@/mobile/src/shared/calls";

export default function Calls() {
  const { chats, groups } = usePersonalChats();
  const { state } = useStore();
  const [tab,setTab] = useState<CallTab>("All");
  const [query,setQuery] = useState("");
  const [links,setLinks] = useState(false);
  const meId = state?.me.id;
  const customer = state?.scope === "customer";
  const peers = useMemo(() => callDirectory(chats, groups, meId, tab), [chats, groups, meId, tab]);
  const rows = useMemo(()=>callRows(peers,query),[peers,query]);
  return <section className="mx-auto w-full max-w-3xl px-3 py-5 sm:p-7">
    <div className="flex items-center justify-between gap-3">
      <h1 aria-label="Calls" className="text-2xl font-semibold"><span className="sm:hidden">{tab==="Contacts"?"Contacts":"Recents"}</span><span className="hidden sm:inline">Calls</span></h1>
      <button aria-expanded={links} onClick={()=>setLinks(!links)} className="flex min-h-11 items-center gap-2 rounded-full px-3 text-sm font-medium text-[var(--accent-strong)] hover:bg-[var(--hover)]"><Link2 size={18}/>Call links</button>
    </div>
    <div hidden={!links}><Meetings/></div>
    <label className="my-3 flex h-11 items-center gap-3 rounded-2xl bg-[var(--input)] px-4 text-[var(--muted)] focus-within:ring-2 focus-within:ring-[var(--accent)]">
      <Search size={18}/><input type="search" aria-label="Search calls" placeholder="Search by name" value={query} onChange={e=>setQuery(e.target.value)} className="min-w-0 flex-1 bg-transparent text-sm text-[var(--text)] outline-none"/>
    </label>
    <div className="flex flex-wrap gap-1" role="group" aria-label="Call history">
      {callTabs.map(t=><button key={t} type="button" aria-pressed={t===tab} onClick={()=>setTab(t)}
        className="flex min-h-11 items-center gap-1.5 rounded-full px-2 text-sm font-medium text-[var(--muted)] hover:bg-[var(--hover)] aria-pressed:bg-[var(--accent-soft)] aria-pressed:text-[var(--accent-strong)] sm:px-4">{t==="Contacts" && <Users size={16}/>}{t}</button>)}
    </div>
    <div className="mt-3">
      {!rows.length && <p className="p-6 text-center text-[var(--muted)]">{!chats ? "Loading calls…" : query ? "No matching names" : tab==="Missed" ? "No missed calls" : tab==="Contacts" ? "Start a personal or group chat to call here." : "No calls here yet. Open Contacts to start a call."}</p>}
      {rows.map(({ id, name, photo, target, time, heading, detail, key, direction, missed, media }) => (
        <div key={key}>
          {heading && <h2 className="px-2 pt-4 pb-1 text-xs font-semibold tracking-wide text-[var(--muted)]">{heading}</h2>}
          <div className="flex items-center gap-3 rounded-2xl px-2 py-3 hover:bg-[var(--hover)]">
          <Link className="flex min-w-0 flex-1 items-center gap-3" href={(customer ? "/c/people?" : "/inbox/customer?") + (target.type === "group" ? "g=" + id : (customer ? "u=" : "p=") + target.userId)}>
            <Avatar photo={photo} name={name} group={target.type === "group"} size={46} />
            <div className="min-w-0 flex-1"><div className="flex items-center gap-2"><span className={missed?"truncate font-semibold text-[var(--danger)]":"truncate font-semibold"}>{name}</span>{time && <time className="ml-auto shrink-0 text-xs text-[var(--muted)]">{time}</time>}</div>
              <div className={missed ? "text-sm text-[var(--danger)]" : "text-sm text-[var(--muted)]"}>
                {missed ? <PhoneMissed size={15} className="inline"/> : direction && (direction==="Incoming" ? <ArrowDownLeft size={16} className="inline"/> : <ArrowUpRight size={16} className="inline"/>)} {detail}
              </div>
            </div>
          </Link>
          <CallHeaderButtons photo={photo} name={name} target={target} mediaOnly={media} />
          </div>
        </div>
      ))}
    </div>
  </section>;
}
