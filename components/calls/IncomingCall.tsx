"use client";

import { useEffect, useState, useRef } from "react";
import { Phone, PhoneOff, Video, VideoOff } from "lucide-react";
import { Avatar } from "@/components/ui";
import { INSECURE_TEXT, mediaSupported } from "@/lib/client/calls/format";
import { useCalls } from "./CallProvider";

import { remainingRingMs } from "../../mobile/src/shared/callTones";
/** The ring: the same sound as the new-order alert. */
const RING_URL = "/sounds/new-order.wav";

/**
 * "Incoming call" (modelled on NewOrderAlert): rings until Accept / Decline, or until the call is answered on another
 * device, cancelled or times out. Browsers may block the sound until the person has clicked the page once — the
 * overlay shows anyway. With the tab in the background, a system notification too (only if already allowed).
 */
export function IncomingCall() {
  const { incoming, accept: acceptCall, decline } = useCalls();
  const [answering, setAnswering] = useState(false);
  const [cameraOffFor, setCameraOffFor] = useState<string | null>(null);
  async function accept(voiceOnly = false) {
    if (answering) return;
    setAnswering(true);
    try { await acceptCall(voiceOnly); } finally { setAnswering(false); }
  }
  const [canMedia, setCanMedia] = useState(true);
  const showing = !!incoming;
  const id = incoming?.id;
  const ringDuration = incoming?.ringSeconds;
  const ringStart = incoming?.ringStartedAt ?? incoming?.createdAt;

  useEffect(() => { setCanMedia(mediaSupported()); }, []);

  // ring while it's up; any change (answered, declined, ended) takes it down and stops the sound
  useEffect(() => {
    if (!showing || answering) return;
    const a = new Audio(RING_URL);
    a.loop = true;
    a.play().catch(() => {}); // autoplay blocked before the first click: the overlay still shows
    return () => { a.muted = true; a.pause(); a.removeAttribute("src"); a.load(); };
  }, [showing, answering]);

  // tab title + a system notification (never asks for permission here)
  useEffect(() => {
    if (!incoming) return;
    const who = incoming.kind === "group" ? `${incoming.createdBy.name} · ${incoming.groupName ?? "Group"}` : incoming.createdBy.name;
    const before = document.title;
    document.title = `Incoming ${incoming.media === "video" ? "video" : "voice"} call · ${who}`;
    let n: Notification | null = null;
    if (document.hidden && typeof Notification !== "undefined" && Notification.permission === "granted") {
      try {
        n = new Notification(incoming.media === "video" ? "Incoming video call" : "Incoming voice call", { body: `${who} is calling`, tag: `call-${incoming.id}` });
        n.onclick = () => { window.focus(); n?.close(); };
      } catch { /* some browsers only allow notifications from a service worker */ }
    }
    return () => { document.title = before; n?.close(); };
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!id || ringStart == null) return;
    // Give the server time to deliver the missed-call event before local cleanup.
    const left = remainingRingMs({ createdAt: ringStart, ringSeconds: ringDuration });
    const t = setTimeout(() => { decline(); }, left + 5000);
    return () => clearTimeout(t);
  }, [id, decline, ringStart, ringDuration]);

  const [previewId, setPreviewId] = useState<string | null>(null);
  const [failedId, setFailedId] = useState<string | null>(null);
  const previewEl = useRef<HTMLVideoElement>(null);
  const preview = !!id && previewId === id && !answering && cameraOffFor !== id && incoming?.media === "video";
  useEffect(() => {
    if (!preview || !id) return;
    let closed = false;
    let stream: MediaStream | undefined;
    const stop = () => {
      closed = true;
      stream?.getTracks().forEach(track => track.stop());
    };
    const hide = () => { if (document.hidden) { stop(); setPreviewId(null); } };
    document.addEventListener("visibilitychange", hide);
    void navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: "user" } }).then(result => {
      stream = result;
      if (closed || !previewEl.current) { stop(); return; }
      previewEl.current.srcObject = result;
    }).catch(() => {
      if (!closed) { setFailedId(id); setCameraOffFor(id); setPreviewId(null); }
    });
    return () => { stop(); document.removeEventListener("visibilitychange", hide); };
  }, [id, preview]);

  if (!incoming) return null;
  const video = incoming.media === "video";
  const cameraOff = video && cameraOffFor === incoming.id;
  const group = incoming.kind === "group";
  const who = incoming.createdBy.name;
  const name = group ? incoming.groupName ?? "Group call" : who;
  const round = (cls: string, icon: React.ReactNode, label: string, onClick: () => void) => (
    <div className="flex flex-col items-center gap-2">
      <button onClick={onClick} aria-label={label} title={label}
        className={`flex h-16 w-16 items-center justify-center rounded-full text-white shadow-lg transition hover:brightness-110 active:scale-95 ${cls}`}>{icon}</button>
      <span className="text-[13px] font-semibold">{label}</span>
    </div>
  );

  if (video) return (
    <div role="alertdialog" aria-label="Incoming video call" className="fixed inset-0 z-[210] overflow-auto bg-[#10232d] text-center text-white"
      style={{ backgroundImage: "linear-gradient(155deg,#133c43,#142634 48%,#081219)" }}>
      {preview && <video ref={previewEl} autoPlay muted playsInline className="absolute inset-0 size-full -scale-x-100 object-cover" />}
      <div className="relative flex min-h-full flex-col items-center justify-between gap-8 px-5 py-10"
        style={{ backgroundImage: preview ? "linear-gradient(#000b,transparent 42%,#000d)" : undefined }}>
        <div className="max-w-full">
          <h2 className="truncate text-3xl font-semibold">{name}</h2>
          <p className="mt-3 flex items-center justify-center gap-2 text-lg"><Video size={21} /> Incoming video call</p>
          {group && <p className="mt-2">{who} is calling</p>}
        </div>
        {!preview && <div className="flex flex-col items-center gap-6">
          <div className="rounded-full bg-white/10 p-3 ring-1 ring-white/15 motion-safe:animate-pulse"><Avatar name={name} size={144} group={group} /></div>
          {canMedia && !cameraOff && <button disabled={answering} className="flex min-h-12 items-center gap-2 rounded-full px-5 hover:bg-white/10" onClick={() => setPreviewId(incoming.id)}><Video size={20}/>Preview</button>}
        </div>}
        <div className="w-full max-w-sm">
          {canMedia ? <>
            <p aria-live="polite" className="text-sm">{cameraOff ? (failedId === incoming.id ? "Camera unavailable. You’ll answer with video off." : "You’ll answer with your camera off") : preview ? "Only you can see this preview" : "Video starts when you answer"}</p>
            <button disabled={answering} onClick={() => { setPreviewId(null); setFailedId(null); setCameraOffFor(cameraOff ? null : incoming.id); }}
              className={"mx-auto mt-3 flex min-h-12 items-center gap-2 rounded-full border border-white/20 px-5 py-3 font-semibold hover:brightness-110 " + (cameraOff ? "bg-white text-slate-900" : "bg-[#24343d]")}>
              {cameraOff ? <Video size={21}/> : <VideoOff size={21}/>}
              {cameraOff ? "Turn on your video" : "Turn off your video"}
            </button>
          </> : <p>{INSECURE_TEXT}. Answer on your phone instead.</p>}
          <div className="mt-7 flex justify-around">
            {round("bg-[#e93648]", <PhoneOff size={28}/>, "Decline", () => { setPreviewId(null); decline(); })}
            {canMedia && round("bg-[#0cab65]", cameraOff ? <VideoOff size={28}/> : <Video size={28}/>, "Accept", () => { setPreviewId(null); void accept(cameraOff); })}
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="fixed inset-0 z-[210] flex items-center justify-center bg-black/60 p-4 backdrop-blur-[3px]" role="alertdialog" aria-label="Incoming voice call">
      <div className="animate-pop max-h-full w-full max-w-sm overflow-y-auto rounded-3xl border border-[var(--border)] bg-[var(--panel-solid)] p-6 text-center shadow-2xl" style={{ backgroundImage: "var(--sheen)" }}>
        <p className="text-[13px] font-semibold tracking-wide text-[var(--muted)]">Incoming voice call</p>
        <div className="relative mx-auto my-5 flex h-[104px] w-[104px] items-center justify-center">
          <span className="absolute inset-0 animate-ping rounded-full bg-[var(--accent)]/25" />
          <span className="relative"><Avatar name={name} size={96} group={group} /></span>
        </div>
        <h2 className="truncate text-2xl font-semibold">{name}</h2>
        <p className="mt-0.5 truncate text-[13.5px] text-[var(--muted)]">{group ? `${who} is calling` : "is calling you"}</p>

        {canMedia ? (
          <>
            <div className="mt-6 flex justify-around">
              {round("bg-[#e5484d]", <PhoneOff size={28} />, "Decline", decline)}
              {round("bg-[#16a34a]", <Phone size={28} />, "Accept", () => accept())}
            </div>
          </>
        ) : (
          <div className="mt-5 space-y-4">
            <p className="rounded-[14px] bg-[var(--panel-2)] px-3 py-2 text-[13px] text-[var(--muted)]">{INSECURE_TEXT}. Answer on your phone instead.</p>
            <div className="flex justify-center">{round("bg-[#e5484d]", <PhoneOff size={28} />, "Decline", decline)}</div>
          </div>
        )}
      </div>
    </div>
  );
}
