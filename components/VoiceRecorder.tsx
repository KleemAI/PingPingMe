"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, Square, Trash2, SendHorizontal } from "lucide-react";

import { Modal } from "./ui";

import { VoiceClip } from "./VoiceClip";

const MAX_MS = 5 * 60_000;
const pickType = () => {
  if (typeof MediaRecorder === "undefined") return "";
  for (const t of ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"]) if (MediaRecorder.isTypeSupported(t)) return t;
  return "";
};

/** Mic button: tap to record a voice note, tap stop to review it (up to 5 minutes). */
export function VoiceRecorder({ onRecorded, disabled, hideIdle }: { hideIdle?: boolean; onRecorded: (f: File) => Promise<boolean>; disabled?: boolean }) {
  const [preview,setPreview] = useState<{file:File;url:string;seconds:number} | null>(null);
  const [sending,setSending] = useState(false);
  const [starting,setStarting] = useState(false);
  const mounted = useRef(false);
  useEffect(()=>{ mounted.current=true; return ()=>{mounted.current=false;}; },[]);
  useEffect(()=>()=>{if(preview) URL.revokeObjectURL(preview.url)},[preview]);
  const [rec, setRec] = useState<MediaRecorder | null>(null);
  const [ms, setMs] = useState(0);
  const [err, setErr] = useState("");
  const chunks = useRef<Blob[]>([]);
  const cancelled = useRef(false);
  const started = useRef(0);

  useEffect(() => {
    if (!rec) return;
    const id = setInterval(() => {
      const t = Date.now() - started.current;
      setMs(t);
      if (t >= MAX_MS && rec.state === "recording") rec.stop();
    }, 250);
    return () => {
      clearInterval(id);
      if (rec.state !== "inactive") {
        cancelled.current = true;
        rec.stop();
        rec.stream.getTracks().forEach(track => track.stop());
      }
    };
  }, [rec]);

  const start = async () => {
    setErr("");
    const type = pickType();
    if (!type || !navigator.mediaDevices?.getUserMedia) { setErr("Voice notes aren't supported in this browser"); return; }
    setStarting(true);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setErr("Allow microphone access to record");
      return;
    }
    finally { setStarting(false); }
    if (!mounted.current) { stream.getTracks().forEach(t=>t.stop()); return; }
    try {
    const r = new MediaRecorder(stream, { mimeType: type });
    chunks.current = [];
    cancelled.current = false;
    r.ondataavailable = (e) => { if (e.data.size) chunks.current.push(e.data); };
    r.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      setRec(null);
      setMs(0);
      if (!mounted.current || cancelled.current || !chunks.current.length) return;
      const base = type.split(";")[0];
      const ext = base === "audio/mp4" ? "m4a" : base === "audio/ogg" ? "ogg" : "webm";
      const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "");
      const file = new File(chunks.current, "voice-"+stamp+"."+ext, {type:base});
      setPreview({file,url:URL.createObjectURL(file),seconds:Math.max(1,Math.round((Date.now()-started.current)/1000))});
    };
    started.current = Date.now();
    r.start(250);
    setRec(r);
    } catch {
      stream.getTracks().forEach(t=>t.stop());
      setErr("Unable to start recording");
    }
  };

  if (preview) return <Modal open title="Review voice note" onClose={()=>{if(!sending)setPreview(null)}}>
    <div className="flex flex-col items-center gap-4">
      <div className="flex w-full justify-center rounded-2xl bg-[var(--input)] p-4"><VoiceClip src={preview.url} initialDuration={preview.seconds} label="Voice note preview"/></div>
      <div className="flex w-full justify-between gap-2">
        <button type="button" disabled={sending} onClick={()=>setPreview(null)} className="flex items-center gap-2 rounded-full bg-[var(--hover)] px-4 py-3 text-[var(--danger)]"><Trash2 size={18}/>Discard</button>
        <button type="button" disabled={sending || disabled} onClick={async()=>{
          setSending(true);
          try { if(await onRecorded(preview.file)) setPreview(null); }
          finally { setSending(false); }
        }} className="flex items-center gap-2 rounded-full bg-[var(--primary)] px-5 py-3 text-[var(--on-primary)]"><SendHorizontal size={18}/>{sending?"Sending…":"Send voice note"}</button>
      </div>
    </div>
  </Modal>;
  if (rec) {
    const s = Math.floor(ms / 1000);
    return (
      <div className="flex items-center gap-1" role="status" aria-live="polite">
        <span className="flex items-center gap-1.5 px-1 text-[13px] font-medium text-rose-600"><span className="h-2 w-2 animate-pulse rounded-full bg-rose-500" />{Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}</span>
        <button type="button" onClick={() => { cancelled.current = true; rec.stop(); }} title="Discard" aria-label="Discard recording" className="p-2 text-[var(--muted)] hover:text-rose-600"><Trash2 size={17} /></button>
        <button type="button" onClick={() => rec.stop()} title="Stop and review" aria-label="Stop and review voice note" className="p-2 text-rose-600"><Square size={17} fill="currentColor" /></button>
      </div>
    );
  }
  if (hideIdle) return null;
  return (
    <>
      <button type="button" onClick={start} disabled={disabled || starting} title={err || "Record a voice note"} aria-label="Record a voice note" className="grid size-11 shrink-0 place-items-center rounded-full bg-[var(--primary)] text-[var(--on-primary)] disabled:opacity-40"><Mic size={19} /></button>
      {err && <span role="alert" className="text-[11.5px] text-rose-600">{err}</span>}
    </>
  );
}
