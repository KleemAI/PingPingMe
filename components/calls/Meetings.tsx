"use client";
import { useEffect, useState } from "react";
import { callsApi } from "@/lib/client/calls/api";
import { meetingCode, meetingTime, qrRuns, type Details, type Meeting } from "@/mobile/src/shared/meetings";
import { useCalls } from "./CallProvider";
import { CalendarClock, Link2, QrCode } from "lucide-react";

const action = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-blue-500/15 px-3 font-medium hover:bg-blue-500/25";
const field = "min-h-11 w-full rounded-xl border border-current/20 bg-transparent px-3";
export function Meetings({callId, initial=""}:{callId?:string; initial?:string}) {
  const { joinGroup } = useCalls();
  const [items,setItems] = useState<Meeting[]>([]);
  const [selected,setSelected] = useState<Details>();
  const [mode,setMode] = useState<"create"|"join"|null>(null);
  const [title,setTitle]=useState("");
  const [when,setWhen]=useState("");
  const [video,setVideo]=useState(false);
  const [input,setInput]=useState("");
  const [note,setNote]=useState("");
  const [busy,setBusy]=useState(false);
  const [now,setNow]=useState(Date.now);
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
    const item=await callsApi.createMeeting(callId?{callId}:{title:title.trim()||"Group call",media:video?"video":"audio",starts:meetingTime(when)});
    setSelected(await callsApi.details(item.code));setItems(list=>[item,...list]);setMode(null);setNow(Date.now());
  });
  const qr=qrRuns(selected?.qr??"");
  return <section className="my-3 space-y-3 text-sm">
    {!selected && (callId ? <button disabled={busy} className={action} onClick={create}><Link2 size={16}/>Create call link</button> :
      <div className="flex flex-wrap gap-2">
        <button className={action} onClick={()=>setMode(mode==="create"?null:"create")}><CalendarClock size={17}/>New or scheduled call</button>
        <button className={action} onClick={()=>setMode(mode==="join"?null:"join")}><QrCode size={17}/>Join with link</button>
      </div>)}
    {mode==="create" && <div className="grid gap-3 rounded-2xl border border-current/15 p-4">
      <input className={field} maxLength={70} placeholder="Meeting name" value={title} onChange={e=>setTitle(e.target.value)}/>
      <label>Start time · leave empty for now<input className={field} type="datetime-local" value={when} onChange={e=>setWhen(e.target.value)}/></label>
      <label><input type="checkbox" checked={video} onChange={e=>setVideo(e.target.checked)}/> Video meeting</label>
      <button disabled={busy} className={action} onClick={create}>Create link</button>
    </div>}
    {mode==="join" && <div className="flex gap-2"><input className={field} placeholder="Paste call link" value={input} onChange={e=>setInput(e.target.value)}/><button className={action} onClick={()=>details(meetingCode(input))}>Preview</button></div>}
    {!selected && !callId && items.map(m=><button key={m.code} className="block w-full rounded-xl bg-blue-500/10 p-3 text-left" onClick={()=>details(m.code)}>
      <strong>{m.title}</strong> · {new Date(m.starts).toLocaleString()} · {m.starts>now?"Scheduled":"Open link"}
    </button>)}
    {selected && <div className="space-y-3 rounded-2xl border border-current/20 p-3">
      <strong>{selected.title} · {selected.media==="video"?"Video":"Voice"}</strong>
      <p>{new Date(selected.starts).toLocaleString()}</p>
      <svg aria-label="Call QR code" viewBox={"0 0 "+qr.size+" "+qr.size} shapeRendering="crispEdges" className="mx-auto w-44 max-w-full bg-white">{qr.runs.map((r,i)=><rect key={i} x={r.x} y={r.y} width={r.length} height={1} fill="#000"/>)}</svg>
      <p className="text-xs">Share privately. Eligible signed-in people with this link can join. Expires {new Date(selected.expires).toLocaleString()} or when the call ends.</p>
      <input className={field} readOnly aria-label="Call link" value={selected.url} onFocus={e=>e.target.select()}/>
      <div className="flex flex-wrap gap-2">
        {!callId && <button disabled={selected.starts>now || busy} className={action+" disabled:opacity-50"} onClick={()=>joinGroup(selected.code,selected.media)}>Join {selected.media==="video"?"video":"voice"} call</button>}
        <button className={action} onClick={()=>run(async()=>{await navigator.clipboard.writeText(selected.url);setNote("Link copied")})}>Copy link</button>
        <a className={action} href={"bizmsg://meeting?code="+selected.code}>Open app</a>
        {!selected.host && selected.starts>now && <button className={action} onClick={()=>run(async()=>setSelected({...selected,...await callsApi.remind(selected.code)}))}>{selected.subscribed?"Cancel reminder":"Remind me"}</button>}
        {selected.host && <button className="p-2 text-rose-400" onClick={()=>run(async()=>{await callsApi.revoke(selected.code);setItems(list=>list.filter(m=>m.code!==selected.code));setSelected(undefined);setNote("Link revoked")})}>Revoke link</button>}
        <button className="p-2" onClick={()=>{setSelected(undefined);setNote("")}}>Close</button>
      </div>
    </div>}
    {note && <p role="status">{note}</p>}
  </section>;
}