"use client";

import { useEffect, useRef, useState } from "react";
import { HelpCircle, Phone, Trash2, Video } from "lucide-react";
import { Avatar } from "./ui";
import type { callConfirmation } from "@/mobile/src/shared/calls";


export type ConfirmOptions = {
  title: string;
  message?: string;
  call?: ReturnType<typeof callConfirmation>["call"];
  ok?: string; // main button text (default "OK")
  cancel?: string; // default "Cancel"
  danger?: boolean; // red button and icon (delete, leave, sign out…)
};
type Open = ConfirmOptions & { resolve: (ok: boolean) => void };

let show: ((o: Open) => void) | null = null;

/**
 * App-styled confirmation box (instead of the browser's plain one).
 * `if (!(await ask({ title, ok: "Delete", danger: true }))) return;` — needs <ConfirmHost /> once (it is in StoreProvider).
 */
export function ask(o: ConfirmOptions | string): Promise<boolean> {
  const opts = typeof o === "string" ? { title: o } : o;
  return new Promise((resolve) => {
    if (!show) { resolve(window.confirm(opts.message ? `${opts.title}\n\n${opts.message}` : opts.title)); return; }
    show({ ...opts, resolve });
  });
}

export function ConfirmHost() {
  const [open, setOpen] = useState<Open | null>(null);
  useEffect(() => { show = setOpen; return () => { show = null; }; }, []);
  const done = (ok: boolean) => { open?.resolve(ok); setOpen(null); };

  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current;
    if (!node || !open) return;
    node.showModal();
    return () => node.close();
  }, [open]);
  if (!open) return null;
  const Icon = open.danger ? Trash2 : HelpCircle;
  const CallIcon = open.call?.media === "video" ? Video : Phone;
  const tone = open.danger ? "var(--danger)" : "var(--accent)";
  return (
    <dialog ref={dialog} aria-labelledby="confirm-title" aria-describedby={open.message ? "confirm-description" : undefined}
      role="alertdialog" onCancel={e=>{e.preventDefault(); done(false);}}
      onClick={e=>{if(e.target===e.currentTarget) done(false);}}
      className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-sm overflow-auto rounded-3xl border border-[var(--border-strong)] bg-[var(--panel-solid)] p-0 text-inherit shadow-2xl backdrop:bg-black/55 backdrop:backdrop-blur-sm">
      <div className="px-5 pb-5 pt-6 text-center" style={{backgroundImage:"var(--sheen)"}}>
        {open.call ? (
          <div aria-hidden="true" className="relative mx-auto mb-4 flex size-20 rounded-full ring-4 ring-[var(--accent-soft)]">
            <Avatar name={open.title} photo={open.call.photo} group={open.call.group} size={80} />
            <span className="absolute -bottom-1 -right-1 grid size-8 place-items-center rounded-full bg-[var(--primary)] text-[var(--on-primary)] ring-[3px] ring-[var(--panel-solid)]">
              <CallIcon size={16} />
            </span>
          </div>
        ) : <span className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full border"
          style={{ color: tone, borderColor: `color-mix(in srgb, ${tone} 35%, transparent)`, background: `color-mix(in srgb, ${tone} 12%, transparent)` }}>
          <Icon size={26} />
        </span>}
        <h2 id="confirm-title" dir="auto" className={open.call ? "text-xl font-semibold [overflow-wrap:anywhere]" : "text-lg font-semibold"}>{open.title}</h2>
        {open.message && <p id="confirm-description" className="mt-1.5 break-words text-[14px] leading-relaxed text-[var(--muted)]">{open.message}</p>}
        <div className="mt-5 flex gap-2">
          <button className="min-h-12 flex-1 rounded-2xl border border-[var(--border)] bg-[var(--panel-2)] px-3 py-2 text-sm font-semibold hover:brightness-95" onClick={() => done(false)}>{open.cancel ?? "Cancel"}</button>
          <button className={"min-h-12 flex-1 rounded-2xl px-3 py-2 text-sm font-semibold hover:brightness-95 " + (open.danger ? "border border-[var(--danger)] text-[var(--danger)]" : "bg-[var(--primary)] text-[var(--on-primary)]")} onClick={() => done(true)}>
            {open.call && <CallIcon aria-hidden="true" className="mr-2 inline-block" size={18} />}
            {open.ok ?? "OK"}
          </button>
        </div>
      </div>
    </dialog>
  );
}
