"use client";
import { useCalls } from "./calls/CallProvider";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ArrowLeftRight, BadgeCheck, MessageCircle, Users, X } from "lucide-react";
import { approvalNotice, recentApproval } from "@/mobile/src/shared/sellerReview";
import { isOrderCancellation } from "@/mobile/src/shared/orderAlerts";
import { emitNotice, subscribeNotices, type Notice } from "@/lib/client/notices";
import { useStore } from "@/lib/client/store";

const SHOW_MS = 10_000; // a notice stays this long, then slides away
const MAX_SHOWN = 3;

type Shown = { key: number; n: Notice; href: string; kind: "pm" | "group" | "p2p" | "verification" };

/** A short, quiet "ding" (no sound file needed). Browsers may block it until the page has been clicked once. */
function ding() {
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(880, ctx.currentTime);
    o.frequency.setValueAtTime(1320, ctx.currentTime + 0.09);
    g.gain.setValueAtTime(0.0001, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.12, ctx.currentTime + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.35);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.36);
    o.onended = () => { void ctx.close(); };
  } catch { /* no sound — the notice still shows */ }
}

/**
 * Live notices in the open web app — what the phone gets as a push: a personal message, being added to a group,
 * and every step of your P2P orders (paid, released, cancelled, appeal, chat…). Small cards at the top right; with the
 * tab in the background a system notification instead. Order alerts are hidden while viewing that order.
 * (A brand-new P2P order has its own full-screen alert: NewOrderAlert.) Rendered once inside StoreProvider.
 */
export function LiveNotices() {
  const {phase} = useCalls();
  const router = useRouter();
  const path = usePathname();
  const { state } = useStore();
  const [shown, setShown] = useState<Shown[]>([]);
  const seq = useRef(0);
  const lastApproval = useRef("");
  const account = state?.me.id;
  const where = useRef({ path, people: "/people" });
  where.current = { path, people: state?.scope === "customer" ? "/c/people" : "/people" };

  const close = useCallback((key: number) => setShown((s) => s.filter((x) => x.key !== key)), []);

  useEffect(() => subscribeNotices((n) => {
    const t = n.data?.type, id = n.data?.id;
    const { path: here, people } = where.current;
    const looking = !document.hidden;
    let item: Omit<Shown, "key">;
    if (t === "p2p-verification" && account && n.data?.approvedAt) {
      const key = "seller_approval_" + account;
      const at = n.data.approvedAt;
      if (lastApproval.current === key + ":" + at) return;
      lastApproval.current = key + ":" + at;
      try {
        if (localStorage.getItem(key) === at) return;
        localStorage.setItem(key, at);
      } catch { /* In private browsing the in-memory check still handles duplicate events. */ }
      item = { n, href: approvalNotice.path, kind: "verification" };
    } else if (t === "p2p-order" && id && n.data?.kind === "appeal") {
      // the team decides appeals: open the appeals page (they aren't part of the order itself)
      if (looking && here === "/p2p/appeals") return;
      item = { n, href: "/p2p/appeals", kind: "p2p" };
    } else if (t === "p2p-order" && id) {
      if (n.data?.kind === "new") return; // NewOrderAlert rings for it
      if (looking && here === `/p2p/order/${id}` && !isOrderCancellation(n)) return;
      item = { n, href: `/p2p/order/${id}`, kind: "p2p" };
    } else if (t === "pm" || t === "group") {
      item = { n, href: people, kind: t };
    } else return; // other kinds already have their own place on the web (inbox badges, calls, reminders)

    if (document.hidden) {
      if (typeof Notification !== "undefined" && Notification.permission === "granted") {
        try {
          const sys = new Notification(n.title, { body: n.body, silent: phase !== "idle", tag: `${t}-${id ?? ""}-${n.data?.kind ?? ""}` });
          sys.onclick = () => { window.focus(); router.push(item.href); sys.close(); };
        } catch { /* some browsers allow notifications only from a service worker */ }
      }
    } else if (phase === "idle") ding();
    const key = ++seq.current;
    setShown((s) => [{ ...item, key }, ...s].slice(0, MAX_SHOWN));
    setTimeout(() => close(key), SHOW_MS);
  }), [router, close, phase, account]);

  useEffect(() => {
    const approval = recentApproval(state?.me);
    if (approval) emitNotice({ ...approvalNotice, data: { type: "p2p-verification", approvedAt: String(approval.at) } });
  }, [state?.me]);

  if (!shown.length) return null;
  return (
    <div className="pointer-events-none fixed top-[60px] right-3 z-[210] flex w-[min(92vw,360px)] flex-col gap-2" aria-live="polite">
      {shown.map((x) => {
        const Icon = x.kind === "verification" ? BadgeCheck : x.kind === "p2p" ? ArrowLeftRight : x.kind === "group" ? Users : MessageCircle;
        return (
          <div key={x.key} role="status" className="animate-pop pointer-events-auto flex items-start gap-3 rounded-[18px] border border-[var(--border-strong)] bg-[var(--panel-solid)] p-3 shadow-2xl">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--accent)]/12 text-[var(--accent-strong)]"><Icon size={18} /></span>
            <button className="min-w-0 flex-1 text-left" onClick={() => { close(x.key); router.push(x.href); }}>
              <p className="truncate text-[13.5px] font-semibold">{x.n.title}</p>
              <p className="mt-0.5 line-clamp-2 text-[12.5px] text-[var(--muted)]">{x.n.body}</p>
            </button>
            <button onClick={() => close(x.key)} aria-label="Dismiss" className="shrink-0 rounded-full p-1 text-[var(--muted)] hover:bg-[var(--hover)]"><X size={15} /></button>
          </div>
        );
      })}
    </div>
  );
}
