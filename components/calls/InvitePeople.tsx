import * as React from "react";
import { Check, Search, UserPlus, X } from "lucide-react";
import { Avatar } from "@/components/ui";
import { callsApi } from "@/lib/client/calls/api";
import type { CallView } from "@/lib/types";
import { createCallPicker } from "../../mobile/src/shared/callPicker";

const useCallPicker = createCallPicker(React);

export function InvitePeople({ call, children }: { call: CallView; children: React.ReactNode }) {
  const picker = useCallPicker(call, callsApi);
  return <>
    <div className="flex min-h-11 items-center gap-2 rounded-2xl bg-white/10 px-3 text-slate-300">
      <Search size={18}/>
      <input aria-label="Search people" placeholder="Search name or @username" value={picker.query}
        disabled={picker.busy} onChange={e => picker.search(e.target.value)}
        className="min-w-0 flex-1 bg-transparent py-3 text-white placeholder:text-slate-300"/>
      {picker.query && <button aria-label="Clear search" disabled={picker.busy} className="p-2" onClick={() => picker.search("")}><X size={18}/></button>}
    </div>
    {!!picker.selected.length && <div className="flex shrink-0 gap-2 overflow-x-auto pt-2">
      {picker.selected.map(p => <button key={p.id} disabled={picker.busy} aria-label={"Deselect " + p.name}
        onClick={() => picker.toggle(p)} className="flex min-h-11 shrink-0 items-center gap-2 rounded-full bg-blue-400/20 px-3 text-blue-100">
        {p.name}<X size={15}/>
      </button>)}
    </div>}
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <>
        <h4 className="pt-4 pb-2 font-semibold text-blue-200">{picker.query ? "Search results" : call.groupId ? "Group members" : "Contacts"}</h4>
        {picker.hint && <p role="status" className="py-2 text-slate-300">{picker.hint}</p>}
        {picker.people.map(p => {
          const checked = picker.selected.some(x => x.id === p.id);
          return <button key={p.id} aria-label={"Select " + p.name} aria-pressed={checked} disabled={picker.busy}
            onClick={() => picker.toggle(p)} className="flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left hover:bg-white/5 aria-pressed:bg-blue-400/15">
            <Avatar name={p.name} size={42}/>
            <span className="min-w-0 flex-1 truncate text-base font-medium">{p.name}
              {p.username && <span className="block truncate text-sm font-normal text-slate-300">@{p.username}</span>}
            </span>
            <span className={checked ? "rounded-full bg-blue-300 p-1 text-slate-950" : "size-6 rounded-full border-2 border-slate-400"}>
              {checked && <Check size={16}/>}
            </span>
          </button>;
        })}
      </>
      <h4 className="mt-3 border-t border-white/10 pt-3 font-semibold text-blue-200">In this call</h4>
      {children}
      {picker.ringing.map(p => <div key={p.userId} className="flex items-center gap-2 py-2">
        <Avatar name={p.name} size={34}/>{p.name}<span className="ml-auto text-slate-300">Ringing…</span>
      </div>)}
    </div>
    {picker.feedback && <p role="status" className="max-h-16 overflow-auto pt-2 whitespace-pre-line text-blue-100">{picker.feedback}</p>}
    {!!picker.selected.length && <button disabled={!picker.active || picker.busy} onClick={() => void picker.invite()}
      className="mt-3 flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-full bg-blue-300 text-base font-semibold text-slate-950 hover:bg-blue-200 disabled:opacity-60">
      <UserPlus size={19}/>{!picker.active ? "Waiting for answer…" : picker.busy ? "Calling…" : "Add to call (" + picker.selected.length + ")"}
    </button>}
  </>;
}
