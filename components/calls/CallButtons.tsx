"use client";

import { memo, useEffect, useState } from "react";
import { Phone, PhoneIncoming, PhoneMissed, PhoneOutgoing, Video, VideoOff } from "lucide-react";
import { useStore } from "@/lib/client/store";
import { INSECURE_TEXT, callLogText, callMissed, mediaSupported } from "@/lib/client/calls/format";
import type { CallLog, CallMedia, CallTarget } from "@/lib/types";
import { useCalls } from "./CallProvider";

/** false during SSR and on pages that aren't https / localhost (the browser gives no microphone there). */
function useMediaOk() {
  const [ok, setOk] = useState(true);
  useEffect(() => { setOk(mediaSupported()); }, []);
  return ok;
}

/**
 * Video + voice icons for a chat header. `blockedText` = why calling isn't possible right now (e.g. you blocked them).
 * Hidden when calls are unavailable.
 */
export function CallHeaderButtons({ target, name, photo, blockedText, mediaOnly }: { name: string; photo?: string; mediaOnly?: CallMedia; target: CallTarget; blockedText?: string }) {
  const { available, startCall } = useCalls();
  const { toast } = useStore();
  const mediaOk = useMediaOk();
  if (!available) return null;
  const go = (media: CallMedia) => {
    if (blockedText) { toast(blockedText, "error"); return; }
    if (!mediaOk) { toast(INSECURE_TEXT, "error"); return; }
    void startCall(target, media, name, photo);
  };
  const cls = "shrink-0 rounded-full p-2 text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)]";
  const tip = !mediaOk ? INSECURE_TEXT : undefined;
  return (
    <>
      {mediaOnly !== "audio" && <button onClick={() => go("video")} title={tip ?? "Video call"} aria-label="Video call" className={mediaOnly?"grid size-11 shrink-0 place-items-center rounded-full bg-[var(--accent-soft)] text-[var(--accent-strong)] hover:bg-[var(--hover)]":cls}><Video size={20} /></button>}
      {mediaOnly !== "video" && <button onClick={() => go("audio")} title={tip ?? "Voice call"} aria-label="Voice call" className={mediaOnly?"grid size-11 shrink-0 place-items-center rounded-full bg-[var(--accent-soft)] text-[var(--accent-strong)] hover:bg-[var(--hover)]":cls}><Phone size={18} /></button>}
    </>
  );
}

/** "Join call (n)" above a group chat while a call is going on in it. */
export function GroupCallBanner({ groupId }: { groupId: string }) {
  const { available, groupCalls, current, elsewhere, joinGroup } = useCalls();
  const { toast } = useStore();
  const mediaOk = useMediaOk();
  if (!available) return null;
  const call = groupCalls.find((g) => g.groupId === groupId && g.state !== "ended");
  if (!call) return null;
  const inIt = current?.call.id === call.id;
  const n = call.participants.filter((p) => p.state === "accepted").length;
  return (
    <button onClick={() => (mediaOk || inIt ? joinGroup(call.id) : toast(INSECURE_TEXT, "error"))}
      className="flex w-full shrink-0 items-center gap-2.5 bg-[#16a34a] px-4 py-2 text-left text-white transition hover:bg-[#15803d]">
      {call.media === "video" ? <Video size={18} /> : <Phone size={17} />}
      <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{call.media === "video" ? "Video call" : "Voice call"} in progress</span>
      <span className="shrink-0 rounded-full border border-white/50 bg-white/20 px-3 py-1 text-[13px] font-bold">{inIt ? "Return to call" : elsewhere === call.id ? "In call in another tab" : `Join call${n ? ` (${n})` : ""}`}</span>
    </button>
  );
}

/** The compact row a finished call leaves in a chat. Click = call back (personal) or join (a group call still going on). */
export const CallLogRow = memo(function CallLogRow({ messageId, log, mine, group, time, onClick, actions, selected }: { messageId: string; log: CallLog; mine: boolean; group: boolean; time: string; onClick?: (id: string) => void; actions?: React.ReactNode; selected?: boolean }) {
  const red = callMissed(log.outcome);
  const text = callLogText(log, mine, group);
  const Icon = log.media === "video" ? (red ? VideoOff : Video) : red ? PhoneMissed : group ? Phone : mine ? PhoneOutgoing : PhoneIncoming;
  return (
    <div className={`my-1.5 flex items-center gap-1 px-[4%] ${group ? "justify-center" : mine ? "flex-row-reverse" : "justify-start"}`}>
      <button type="button" onClick={onClick ? () => onClick(messageId) : undefined} disabled={!onClick} aria-pressed={selected} title={selected !== undefined ? "Select call entry" : onClick ? (group ? "Join the call" : log.media === "video" ? "Video call back" : "Call back") : undefined}
        className={`flex max-w-[85%] items-center gap-2.5 rounded-2xl px-3 py-2 text-left shadow-[0_1px_2px_rgba(0,0,0,0.12)] transition enabled:hover:brightness-95 disabled:cursor-default ${group ? "glass" : mine ? "bg-[var(--bubble-out)]" : "bg-[var(--bubble-in)]"}`}>
        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${red ? "bg-[var(--danger)]/12 text-[var(--danger)]" : "bg-[var(--accent-soft)] text-[var(--accent)]"}`}><Icon size={17} /></span>
        <span className="min-w-0">
          <span className={`block truncate text-[14px] font-semibold ${red ? "text-[var(--danger)]" : ""}`}>{text}</span>
          <span className="block text-[11.5px] text-[var(--muted)]">{time}</span>
        </span>
      </button>
      {actions}
    </div>
  );
});
