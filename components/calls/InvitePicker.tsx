"use client";
import {useEffect,useRef,useState} from "react";
import {Check,Copy,QrCode,Share2,X} from "lucide-react";
import {Avatar} from "../ui";
import {usePersonalChats} from "../People";
import {usePeopleSearch} from "@/lib/client/usePeopleSearch";
import {useStore} from "@/lib/client/store";
import {sealTo} from "@/lib/client/e2e";
import {callsApi} from "@/lib/client/calls/api";
import {inviteTargets,meetingInvite,qrRuns,sendInvitations,type InviteTarget,type Meeting} from "@/mobile/src/shared/meetings";

export function InvitePicker({meeting,close}:{meeting:Meeting;close:()=>void}){
  const {state,act,toast}=useStore();
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const d=dialog.current!;d.showModal();return ()=>d.close()},[]);
  const details=callsApi.details;
  const seal=(members:string[],text:string)=>sealTo(me,members,{text,files:[]});
  const [q,setQ]=useState("");
  const [picked,setPicked]=useState<InviteTarget[]>([]);
  const [busy,setBusy]=useState(false);
  const [note,setNote]=useState("");
  const [qr,setQR]=useState<ReturnType<typeof qrRuns>>();
  const {chats,groups,communities,reload}=usePersonalChats();
  const {found,searching,failed}=usePeopleSearch(q,state?.scope==="customer");
  const me=state?.me.id??"";
  const rows=inviteTargets(me,chats,groups,communities,found,q);
  const checked=(item:InviteTarget)=>picked.some(p=>p.key===item.key);
  function toggle(item:InviteTarget){
    if(busy)return;
    setNote("");
    setPicked(prev=>prev.some(p=>p.key===item.key)?prev.filter(p=>p.key!==item.key):[...prev,item]);
  }
  async function run(fn:()=>Promise<void>){
    if(busy)return;
    setNote("");setBusy(true);
    try{await fn()}catch(e){setNote(e instanceof Error?e.message:"Unable to share this invitation.")}
    finally{setBusy(false)}
  }
  const invite=meetingInvite(meeting);
  function send(){
    if(!picked.length || !me)return;
    void run(async()=>{
      await details(meeting.code);
      const retry=await sendInvitations(picked,invite.text+"\n"+invite.url,seal,
        (type,data)=>act(type,data,undefined,{quiet:true,silent:true}));
      const sent=picked.length-retry.length;
      if(sent)void reload();
      if(retry.length){
        setPicked(retry);setNote(sent+" sent. Couldn't send to "+retry.map(x=>x.name).join(", ")+". Retry or change your selection.");
      }else{close();toast(sent===1?"Invitation sent":"Sent to "+sent+" chats")}
    })
  }
  const showQR=()=>void run(async()=>setQR(qrRuns((await details(meeting.code)).qr)));
  const empty=searching?"Loading…":failed?"Couldn’t load people. Try again.":"No matching chats";
  const back=()=>{if(!busy){if(qr)setQR(undefined);else close()}};

  const copy=()=>void run(async()=>{
    if(!navigator.clipboard?.writeText)throw Error("Clipboard unavailable. Select the link in the invitation.");
    await navigator.clipboard.writeText(invite.url);setNote("Link copied");
  });
  const external=()=>void run(async()=>{
    if(!navigator.share || (navigator.canShare && !navigator.canShare(invite)))throw Error("Use Copy link to share from this browser.");
    try{await navigator.share(invite)}catch(e){if(!(e instanceof Error && e.name==="AbortError"))throw e}
  });
  const action="flex flex-1 flex-col items-center justify-center gap-1 rounded-xl bg-[var(--accent-soft)] p-2 text-xs font-medium text-[var(--accent-strong)]";
  return <dialog ref={dialog} aria-label="Share invitation" onCancel={e=>{e.preventDefault();back()}}
    className="m-auto w-[min(94vw,460px)] rounded-3xl bg-[var(--panel-solid)] text-[var(--text)] shadow-xl backdrop:bg-black/55">
    <div className="flex max-h-[88dvh] flex-col gap-3 p-4">
      <header className="flex items-center justify-between gap-2">
        <div className="min-w-0"><h2 className="text-xl font-semibold">{qr?"QR code":"Share in pingpingme"}</h2><p className="truncate text-sm text-[var(--muted)]">{meeting.title}</p></div>
        <button aria-label={qr?"Back":"Close share"} disabled={busy} className="grid size-11 place-items-center" onClick={back}><X size={21}/></button>
      </header>
      {qr?<svg aria-label="Invitation QR code" viewBox={`0 0 ${qr.size} ${qr.size}`} shapeRendering="crispEdges" className="mx-auto w-72 max-w-full bg-white">{qr.runs.map((r,i)=><rect key={i} x={r.x} y={r.y} width={r.length} height={1} fill="black"/>)}</svg>:<>
        <input aria-label="Search recipients" placeholder="Search users, groups and communities" className="min-h-11 rounded-xl bg-[var(--panel-2)] px-3 text-sm" value={q} onChange={e=>setQ(e.target.value)}/>
        {picked.length>0 && <div className="flex shrink-0 gap-2 overflow-auto">{picked.map(p=><button className="flex shrink-0 items-center gap-2 rounded-full bg-[var(--accent-soft)] px-3 py-2 text-sm" key={p.key} onClick={()=>toggle(p)}>{p.name}<X size={14}/></button>)}</div>}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {!rows.length && <p className="p-3 text-sm">{empty}</p>}
          {(["Users","Groups","Communities"] as const).map(kind=>{
            const list=rows.filter(r=>r.kind===kind);
            return list.length?<section key={kind}><h3 className="p-2 text-sm font-semibold text-[var(--muted)]">{kind}</h3>
              {list.map(r=><button key={r.key} role="checkbox" aria-checked={checked(r)} disabled={busy} onClick={()=>toggle(r)} className="flex w-full items-center gap-3 rounded-xl p-2 text-left hover:bg-[var(--hover)] aria-checked:bg-[var(--accent-soft)]">
                <Avatar name={r.name} photo={r.photo} group={kind==="Groups"} community={kind==="Communities"}/>
                <span className="min-w-0 flex-1"><strong className="block truncate">{r.name}</strong><span className="text-xs text-[var(--muted)]">{r.label}</span></span>
                <span className="grid size-6 place-items-center rounded-full border border-current/30">{checked(r)&&<Check size={16}/>}</span>
              </button>)}</section>:null
          })}
        </div>
        <div className="flex gap-2">
          <button className={action} disabled={busy} onClick={external}><Share2 size={18}/>Share externally</button>
          <button className={action} disabled={busy} onClick={copy}><Copy size={18}/>Copy link</button>
          <button className={action} disabled={busy} onClick={showQR}><QrCode size={18}/>QR code</button>
        </div>
        <button disabled={busy||!picked.length} className="min-h-11 rounded-xl bg-[var(--accent)] font-semibold text-[var(--on-primary)] disabled:opacity-50" onClick={send}>Send{picked.length?" ("+picked.length+")":""}</button>
      </>}
      {note&&<p role="status" className="text-sm">{note}</p>}
    </div>
  </dialog>
}
