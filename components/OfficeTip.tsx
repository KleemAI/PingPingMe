"use client";

import { useEffect, useState } from "react";
import { Lightbulb, X } from "lucide-react";
import type { OfficeKind } from "@/lib/office";
import { OFFICE_TIPS, tipKey } from "@/lib/officeTips";

/** The first-time "how it works" tip for an Office file kind; "Got it" hides it for good (on this browser). */
export function OfficeTip({ kind }: { kind: OfficeKind }) {
  const tip = OFFICE_TIPS[kind];
  const [show, setShow] = useState(false);
  useEffect(() => {
    try { setShow(!!tip && !localStorage.getItem(tipKey(kind))); } catch { setShow(!!tip); }
  }, [kind, tip]);
  if (!show || !tip) return null;
  const hide = () => { setShow(false); try { localStorage.setItem(tipKey(kind), "1"); } catch { /* private window */ } };
  return (
    <div className="flex items-start gap-3 border-b border-[var(--border)] bg-[var(--accent-soft)] px-4 py-2.5 md:px-5" role="note">
      <Lightbulb size={18} className="mt-0.5 shrink-0 text-[var(--accent-strong)]" />
      <p className="min-w-0 flex-1 text-[13px] leading-snug">{tip.web}</p>
      <button onClick={hide} className="shrink-0 rounded-lg px-2.5 py-1 text-[12.5px] font-semibold text-[var(--accent-strong)] hover:bg-[var(--hover)]">Got it</button>
      <button onClick={hide} aria-label="Hide tip" className="shrink-0 rounded-full p-1 text-[var(--muted)] hover:bg-[var(--hover)]"><X size={15} /></button>
    </div>
  );
}
