"use client";

import { useEffect, useState } from "react";
import { Phone, PhoneOff, Video } from "lucide-react";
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

  if (!incoming) return null;
  const video = incoming.media === "video";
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

  return (
    <div className="fixed inset-0 z-[210] flex items-center justify-center bg-black/60 p-4 backdrop-blur-[3px]" role="alertdialog" aria-label={video ? "Incoming video call" : "Incoming voice call"}>
      <div className="animate-pop w-full max-w-sm rounded-3xl border border-[var(--border)] bg-[var(--panel-solid)] p-6 text-center shadow-2xl" style={{ backgroundImage: "var(--sheen)" }}>
        <p className="text-[13px] font-semibold tracking-wide text-[var(--muted)]">{video ? "Incoming video call" : "Incoming voice call"}</p>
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
              {round("bg-[#16a34a]", video ? <Video size={28} /> : <Phone size={28} />, "Accept", () => accept())}
            </div>
            {video && (
              <button onClick={() => accept(true)} className="mx-auto mt-4 flex items-center gap-1.5 rounded-full px-4 py-2 text-[14px] font-medium hover:bg-[var(--hover)]">
                <Phone size={16} /> Accept as voice
              </button>
            )}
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
