"use client";

import { useEffect, useState } from "react";
import { Loader2, Maximize2, PhoneOff } from "lucide-react";
import { callDuration, callEndText } from "@/lib/client/calls/format";
import { useCalls } from "./CallProvider";
import type { CallRoomProps } from "./CallRoom";

type RoomComponent = React.ComponentType<CallRoomProps>;
function RoomLoadError({onHangUp}: CallRoomProps) {
  return <div className="flex h-full items-center justify-center gap-4">
    Unable to load the call. <button onClick={onHangUp}>End call</button>
  </div>;
}

/**
 * The in-page call screen: full-screen over the app while a call is on (it can be folded into a small floating bar so
 * the chats stay usable), and for a moment after the other side ended it, how it ended.
 */
export function CallScreen() {
  const calls = useCalls();
  const { current, ended, meId, minimized, setMinimized } = calls;
  const callId = current?.call.id;
  const groupId = current?.call.kind === "group" ? current.call.groupId : undefined;
  const [admin, setAdmin] = useState(false);
  const [CallRoom, setRoomComponent] = useState<RoomComponent | null>(null);
  const needsRoom = !!callId || !!calls.incoming;
  useEffect(() => {
    if (CallRoom && CallRoom !== RoomLoadError) return;
    if (CallRoom === RoomLoadError && needsRoom) return;
    let live = true;
    const timer = setTimeout(() => {
      void import("./CallRoom").then(module => {
        if (live) setRoomComponent(() => module.default);
      }).catch(() => { if (live && needsRoom) setRoomComponent(() => RoomLoadError); });
    }, needsRoom ? 0 : 1800);
    return () => { live = false; clearTimeout(timer); };
  }, [CallRoom, needsRoom]);

  // a group admin may end the call for everyone (as may whoever started it)
  useEffect(() => {
    setAdmin(false);
    if (!groupId) return;
    let live = true;
    fetch("/api/people", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { groups?: { id: string; admin: boolean }[] } | null) => { if (live) setAdmin(!!d?.groups?.find((g) => g.id === groupId)?.admin); })
      .catch(() => {});
    return () => { live = false; };
  }, [groupId]);

  // Esc folds the call away instead of doing nothing
  useEffect(() => {
    if (!callId || minimized) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setMinimized(true); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [callId, minimized, setMinimized]);

  if (!current) {
    if (!ended) return null;
    const text = callEndText(ended.endReason, ended.createdBy.id === meId);
    return (
      <div className="fixed inset-0 z-[150] flex flex-col items-center justify-center gap-3 bg-[#0E1621] p-6 text-white" role="status">
        <span className="flex h-16 w-16 items-center justify-center rounded-full bg-[#e5484d]/15 text-[#ff6b70]"><PhoneOff size={30} /></span>
        <div className="text-[20px] font-semibold">{text}</div>
        {ended.endReason === "completed" && !!ended.durationMs && <div className="text-[14px] text-white/70">{callDuration(ended.durationMs)}</div>}
      </div>
    );
  }

  const call = current.call;
  const group = call.kind === "group";
  const title = group ? call.groupName ?? "Group call" : call.peer?.name ?? call.participants.find((p) => p.userId !== meId)?.name ?? "Call";
  const canEndForAll = group && (admin || call.createdBy.id === meId);

  return (
    <>
      <div className={minimized ? "fixed bottom-20 right-4 z-[149] h-36 w-56 overflow-hidden rounded-2xl shadow-lg pointer-events-none [&_button]:hidden [&_div.absolute:not(:has(video))]:hidden" : "fixed inset-0 z-[150] bg-[#0E1621] text-white"} aria-hidden={minimized}>
        {CallRoom ? <CallRoom key={call.id} current={current} meId={meId} title={title} canEndForAll={canEndForAll} hidden={minimized}
          onHangUp={() => { void calls.leave(); }}
          onEndForAll={() => { void calls.end(); }}
          onRejoin={calls.rejoin} onRoomClosed={calls.settle} onMovedAway={calls.movedAway} onMinimize={() => setMinimized(true)} />
          : <div className="flex h-full items-center justify-center gap-4"><Loader2 className="animate-spin" size={30}/><button onClick={() => void calls.leave()}>End call</button></div>}
      </div>
      {minimized && (
        <div className="animate-pop fixed right-4 bottom-4 z-[150] flex items-center gap-2 rounded-full border border-white/10 bg-[#16a34a] py-1.5 pr-1.5 pl-4 text-white shadow-xl">
          <button onClick={() => setMinimized(false)} className="flex min-w-0 items-center gap-2 text-left text-[13.5px] font-semibold">
            <Maximize2 size={15} /> <span className="max-w-[180px] truncate">{title}</span> <span className="font-normal opacity-85">· Return to call</span>
          </button>
          <button onClick={() => { void calls.leave(); }} aria-label={group ? "Leave call" : "End call"} title={group ? "Leave call" : "End call"}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-[#e5484d] hover:brightness-110"><PhoneOff size={15} /></button>
        </div>
      )}
    </>
  );
}
