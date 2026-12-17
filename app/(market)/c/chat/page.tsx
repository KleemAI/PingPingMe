"use client";

import { useEffect, useState } from "react";
import { useChatOptions, useChatPrefs, useClearUnreadMark } from "@/components/ChatFolders";
import { useClickAway } from "@/components/ui";
import { Clock, Mail, Phone, MoreVertical } from "lucide-react";
import { useStore } from "@/lib/client/store";
import type { CustomerState } from "@/lib/types";
import { Composer, DisappearingPicker, MessageList, disappearLabel } from "@/components/Thread";
import { Avatar } from "@/components/ui";
import { sendNow, useOutbox, withOutbox } from "@/lib/client/outbox";
import { ScheduledBar, editToast, repeatEditPayload, repeatPayload, scheduledToast, useScheduled } from "@/components/Scheduled";

/** The customer's chat with our team (text, photos, videos, documents, voice notes). It lands in the team's Customer inbox. */
export default function CustomerChat() {
  const { state, act } = useStore();
  const cs = state as CustomerState;
  const b = cs.business;
  const name=b.name==="Your Company"?"pingpingme support":b.name;
  const [menu,setMenu]=useState(false);
  const menuRef=useClickAway<HTMLDivElement>(menu,()=>setMenu(false));
  const support={kind:"conv",id:"support"} as const;
  const options=useChatOptions({...support,name,unread:0,canClear:true});
  useClearUnreadMark(useChatPrefs(),support);
  const latest=cs.messages.at(-1)?.createdAt ?? 0;
  useEffect(()=>{
    try {localStorage.setItem("support-seen-"+cs.me.id,String(latest))} catch {}
  },[latest,cs.me.id]);
  const scheduled = useScheduled("chat", "");
  // my messages still on their way show at once with a clock ("in" = from me, the customer)
  const outbox = useOutbox("chat");
  const shown = withOutbox("chat", outbox, cs.messages, { direction: "in", authorId: cs.me.id, authorName: cs.me.name, audience: "customer" });
  return (
    <div className="flex h-full flex-col">
      <header className="flex shrink-0 items-center gap-3 glass-bar border-b border-[var(--border)] px-4 py-2.5">
        <Avatar name={name} size={38} />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[15px] font-semibold">{name}</h1>
          <p className="flex flex-wrap gap-x-3 text-[12px] text-[var(--muted)]">
            <span>Team support · Visible to staff</span>
            {b.hours && <span className="flex items-center gap-1"><Clock size={12} /> {b.hours}</span>}
            {b.phone && <a href={`tel:${b.phone.replace(/\s/g, "")}`} className="flex items-center gap-1 hover:underline"><Phone size={12} /> {b.phone}</a>}
            {b.email && <a href={`mailto:${b.email}`} className="hidden items-center gap-1 hover:underline sm:flex"><Mail size={12} /> {b.email}</a>}
          </p>
        </div>
        <DisappearingPicker value={cs.disappearSeconds} onChange={(v) => act("chat.disappearing", { seconds: v }, v ? `Disappearing messages: ${disappearLabel(v)}` : "Disappearing messages off")} />
        <div className="relative" ref={menuRef}>
          <button aria-label="Chat options" aria-expanded={menu} onClick={()=>setMenu(!menu)} className="pp-icon grid"><MoreVertical size={19}/></button>
          {menu && <div className="absolute right-0 top-full z-30 min-w-52 rounded-xl border border-[var(--border)] bg-[var(--panel-solid)] py-1 shadow-lg">{options.items(()=>setMenu(false))}</div>}
        </div>
        {options.picker}
      </header>
      {/* "in" = from the customer to us → their own messages on the right */}
      <MessageList messages={shown} side={(m) => (m.direction === "in" ? "right" : "left")} />
      <ScheduledBar items={scheduled.items} textOf={(s) => s.text}
        onSave={(s, { repeat, ...c }) => act("scheduled.edit", { id: s.id, ...c, ...repeatEditPayload(repeat) }, editToast({ ...c, repeat }, s))} />
      <Composer draftId={"support"}
        modes={[{ id: "customer", kind: "customer", label: "Message", hint: "Text, photos, videos, documents or a voice note" }]}
        allowViewOnce
        onSend={async (_m, text, attachments, opts) => {
          // the bubble shows at once and says itself if it didn't go, so the box clears right away
          const viewOnce = opts?.viewOnce;
          sendNow("chat", { text, attachments, viewOnce }, cs.messages.map((m) => m.id),
            () => act("chat.send", { text, attachments: attachments.map((a) => a.id), viewOnce }, undefined, { quiet: true, silent: true }));
        }}
        onSchedule={(_m, text, attachments, sendAt, opts) => act("scheduled.create", { kind: "chat", text, attachments: attachments.map((a) => a.id), viewOnce: opts?.viewOnce, sendAt, ...repeatPayload(opts) }, scheduledToast(sendAt, opts?.repeat))}
      />
    </div>
  );
}
