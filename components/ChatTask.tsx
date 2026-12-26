"use client";

import { useState } from "react";
import { CalendarClock, Check, ListChecks, X } from "lucide-react";
import { taskChatDate, taskConsent, taskStatus } from "@/mobile/src/shared/taskChat";
import type { TaskChatCard } from "@/lib/types";
import { useStore } from "@/lib/client/store";

export function ChatTask({ card, mine, selecting }: { card: TaskChatCard; mine: boolean; selecting: boolean }) {
  const { act } = useStore();
  const [busy, setBusy] = useState(false);
  const pending = card.status === "pending" && !mine;
  async function respond(accept: boolean) {
    if (busy || !pending) return;
    setBusy(true);
    try {
      await act("task.respond", { id: card.id, accept }, accept ? "Added to your to-do list" : "To-do declined");
    } catch { /* act displays the error */ }
    finally { setBusy(false); }
  }
  return (
    <div className="w-[270px] max-w-full space-y-2 py-1">
      <div className="flex items-center gap-1.5 pr-4 text-xs font-semibold">
        <ListChecks size={17} className="text-[var(--accent-strong)]" /> To-Do
        <span className={`ml-auto rounded-full bg-[var(--panel-solid)] px-2 py-0.5 ${card.status === "accepted" ? "text-[var(--accent-strong)]" : card.status === "declined" ? "text-[var(--danger)]" : "text-[var(--muted)]"}`}>
          {taskStatus(card)}
        </span>
      </div>
      <div className="font-semibold [overflow-wrap:anywhere]">{card.title}</div>
      <div className="flex items-center gap-1.5 text-[13px] leading-5"><CalendarClock size={15} className="shrink-0" />{taskChatDate(card)}</div>
      {pending && <>
        <p className="border-t border-[var(--border)] pt-2 text-xs leading-[17px] text-[var(--muted)]">{taskConsent}</p>
        <div className="flex gap-2">
          <button type="button" disabled={busy || selecting} onClick={() => void respond(false)}
            className="flex min-h-10 flex-1 items-center justify-center gap-1 rounded-xl border border-[var(--border-strong)] text-sm font-semibold hover:bg-[var(--hover)] disabled:opacity-50"><X size={16} /> Decline</button>
          <button type="button" disabled={busy || selecting} onClick={() => void respond(true)}
            className="flex min-h-10 flex-1 items-center justify-center gap-1 rounded-xl bg-[var(--accent-strong)] text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50"><Check size={16} /> Accept</button>
        </div>
      </>}
    </div>
  );
}
