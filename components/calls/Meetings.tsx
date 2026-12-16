"use client";
import { useEffect, useState } from "react";
import { callsApi } from "@/lib/client/calls/api";
import { reminderStatus, meetingCode, meetingStart, localMeetingDate, qrRuns, type Details, type Meeting } from "@/mobile/src/shared/meetings";
import { useCalls } from "./CallProvider";
import { InvitePicker } from "./InvitePicker";
import { CalendarClock, Link2, QrCode, Share2 } from "lucide-react";

const action = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-blue-500/15 px-3 font-medium hover:bg-blue-500/25";
const field = "min-h-11 w-full rounded-xl border border-current/20 bg-transparent px-3";

export function Meetings({callId, initial="",createInitially=false}:{createInitially?:boolean;callId?:string; initial?:string}) {
  const { joinGroup } = useCalls();
  const [items,setItems] = useState<Meeting[]>([]);
  const [selected,setSelected] = useState<Details>();
  const [mode,setMode] = useState<"create"|"join"|null>(createInitially?"create":null);
  const [title,setTitle]=useState("");
  const [date,setDate]=useState("");
  const [time,setTime]=useState("");
  function pickTime(value:string | null) {
    setTime(value || "");
    if (value && !date) setDate(localMeetingDate());
  }
  const [video,setVideo]=useState(false);
  const [input,setInput]=useState("");
  const [note,setNote]=useState("");
  const [busy,setBusy]=useState(false);
  const [now,setNow]=useState(Date.now);
  const reminder=selected && !callId ? reminderStatus(selected,now) : null;
  function toggleReminder(){
    if(!selected || !reminder?.button || busy)return;
    const current=selected;
    void run(async()=>{
      const result=await callsApi.remind(current.code);
      setSelected(value=>value?.code===current.code?{...value,...result}:value);
      callsApi.meetings().then(({meetings})=>setItems(meetings)).catch(()=>{});
    });
  }
  async function run(fn:()=>Promise<void>) {
    setBusy(true);setNote("");
    try {await fn()} catch(e){setNote(e instanceof Error?e.message:"Unavailable")} finally{setBusy(false)}
  }
  useEffect(()=>{
    let live=true;
    const report=(e:Error)=>{if(live) setNote(e.message)};
    if(initial) void callsApi.details(initial).then(value=>{if(live)setSelected(value)}).catch(report);
    else if(!callId) void callsApi.meetings().then(value=>{if(live)setItems(value.meetings)}).catch(report);
    const timer=setInterval(()=>setNow(Date.now()),10000);
    return ()=>{live=false;clearInterval(timer)};
  },[initial,callId]);
  const details=(code:string)=>run(async()=>{
    if(!code) throw Error("Paste a valid meeting link");
    setSelected(await callsApi.details(code));setMode(null);
  });
  const create=()=>run(async()=>{
    const item=await callsApi.createMeeting(callId?{callId}:{title:title.trim()||"Group call",media:video?"video":"audio",starts:meetingStart(date,time)});
    setSelected(await callsApi.details(item.code));setItems(list=>[item,...list]);setMode(null);setNow(Date.now());
  });
  const [sharing,shareMeeting]=useState<Meeting>();
  const qr=qrRuns(selected?.qr??"");
  return <section className="my-3 space-y-3 text-sm">
    {sharing && <InvitePicker meeting={sharing} close={()=>shareMeeting(undefined)}/>}
    {!selected && (callId ? <button disabled={busy} className={action} onClick={create}><Link2 size={16}/>Create call link</button> :
      <div className="flex flex-wrap gap-2">
        <button className={action} onClick={()=>setMode(mode==="create"?null:"create")}><CalendarClock size={17}/>New or scheduled call</button>
        <button className={action} onClick={()=>setMode(mode==="join"?null:"join")}><QrCode size={17}/>Join with link</button>
      </div>)}
    {mode==="create" && <div className="grid gap-3 rounded-2xl border border-current/15 p-4">
      <input className={field} maxLength={70} placeholder="Meeting name" value={title} onChange={e=>setTitle(e.target.value)}/>
      <fieldset className="min-w-0 space-y-2">
        <legend className="font-medium">Start time · local</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="grid min-w-0 gap-1">Date
            <input className={field+" min-w-0 dark:[color-scheme:dark]"} type="date" min={localMeetingDate()} value={date}
              onChange={e=>{setDate(e.target.value);if(!e.target.value)setTime("")}}/>
          </label>
          <label className="grid min-w-0 gap-1">Time
            <input className={field+" min-w-0 dark:[color-scheme:dark]"} type="time" value={time}
              onChange={e=>pickTime(e.target.value)}/>
          </label>
        </div>
        {date ? <button type="button" className="min-h-11 font-medium text-[var(--accent-strong)]" onClick={()=>{setDate("");setTime("")}}>Clear schedule</button>
          : <p className="text-[var(--muted)]">Leave both empty to start now.</p>}
      </fieldset>
      <label><input type="checkbox" checked={video} onChange={e=>setVideo(e.target.checked)}/> Video meeting</label>
      <button disabled={busy} className={action} onClick={create}>Create link</button>
    </div>}
    {mode==="join" && <div className="flex gap-2"><input className={field} placeholder="Paste call link" value={input} onChange={e=>setInput(e.target.value)}/><button className={action} onClick={()=>details(meetingCode(input))}>Preview</button></div>}
    {!selected && !callId && items.map(m=><div key={m.code} className="flex items-center gap-2">
      <button className="min-w-0 flex-1 rounded-xl bg-blue-500/10 p-3 text-left break-words" onClick={()=>details(m.code)}>
      <strong>{m.title}</strong> · {new Date(m.starts).toLocaleString()} · {m.starts>now?"Scheduled":"Open link"}
      </button>
      <button type="button" className={action} disabled={busy} onClick={()=>shareMeeting(m)} aria-label={"Share "+m.title}><Share2 size={18}/>Share</button>
    </div>)}
    {selected && <div className="space-y-3 rounded-2xl border border-current/20 p-3">
      <strong>{selected.title} · {selected.media==="video"?"Video":"Voice"}</strong>
      <p>{new Date(selected.starts).toLocaleString()}</p>
      {reminder?.message && <p role="status" className="text-[var(--muted)]">{reminder.message}</p>}
      {reminder?.button && <button type="button" className={action+" w-full"} disabled={busy} onClick={toggleReminder}>{reminder.button}</button>}
      {note && <p role="status">{note}</p>}
      <svg aria-label="Call QR code" viewBox={"0 0 "+qr.size+" "+qr.size} shapeRendering="crispEdges" style={{width:qr.size*7,backgroundColor:"#fff",aspectRatio:"1",colorScheme:"light"}} className="mx-auto block max-w-full">{qr.runs.map((r,i)=><rect key={i} x={r.x} y={r.y} width={r.length} height={1} fill="#000"/>)}</svg>
      {!callId && <p className="font-medium">{selected.host ? "Join first to start the call. Guests can then join with this code." : "The host must start the call before you join."}</p>}
      <p className="text-xs">Share privately. Eligible signed-in people with this link can join. Expires {new Date(selected.expires).toLocaleString()} or when the call ends.</p>
      <input className={field} readOnly aria-label="Call link" value={selected.url} onFocus={e=>e.target.select()}/>
      <div className="flex flex-wrap gap-2">
        {!callId && <button disabled={selected.starts>now || busy} className={action+" disabled:opacity-50"} onClick={()=>joinGroup(selected.code,selected.media)}>Join {selected.media==="video"?"video":"voice"} call</button>}
        <button type="button" disabled={busy} className={action} onClick={()=>shareMeeting(selected)}><Share2 size={18}/>Share link</button>
        <button className={action} onClick={()=>run(async()=>{await navigator.clipboard.writeText(selected.url);setNote("Link copied")})}>Copy link</button>
        <a className={action} href={"bizmsg://meeting?code="+selected.code}>Open in pingpingme</a>
        {selected.host && <button className="p-2 text-rose-400" onClick={()=>run(async()=>{await callsApi.revoke(selected.code);setItems(list=>list.filter(m=>m.code!==selected.code));setSelected(undefined);setNote("Link revoked")})}>Revoke link</button>}
        <button className="p-2" onClick={()=>{setSelected(undefined);setNote("")}}>Close</button>
      </div>
    </div>}
    {!selected && note && <p role="status">{note}</p>}
  </section>;
}