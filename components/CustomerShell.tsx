"use client";

import ThemePicker from "@/components/layout/ThemePicker";

import Link from "next/link";
import TeamRail from "./layout/TeamRail";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowLeftRight, BadgeCheck, Briefcase, ClipboardList, LogOut, Menu, Phone, MessageCircle, MessagesSquare, ScanLine, ShieldAlert, ShoppingBag, X } from "lucide-react";
import { logout, useStore } from "@/lib/client/store";
import { DevicesButton } from "./LinkedDevices";
import { usePersonalChats } from "./People";
import type { CustomerState } from "@/lib/types";

import { Avatar } from "./ui";
import { ReminderAlerts } from "./Reminders";
import { TodoAlerts, TodoButton } from "./Todo";
import { StorageMeter } from "./Storage";
import { AppShellSkeleton } from "./Skeleton";

/** Customer area with a side menu that becomes a drawer on phones. */
export default function CustomerShell({ children }: { children: React.ReactNode }) {
  const { state } = useStore();
  const { unread: pmUnread } = usePersonalChats();
  const path = usePathname();

  const [drawer, setDrawer] = useState(false);
  useEffect(() => setDrawer(false), [path]);

  if (!state || state.scope !== "customer") {
    return <AppShellSkeleton navItems={7} topBar="mobile" />;
  }
  const cs = state as CustomerState;
  const openRequests = cs.requests.filter((r) => !["completed", "cancelled"].includes(r.status)).length;
  const nav = [
    { href: "/c/people", label: "Chats", icon: MessagesSquare, badge: pmUnread },
    { href: "/c/calls", label: "Calls", icon: Phone, badge: 0 },
    { section:"Shop", href: "/c/products", label: "Products & services", icon: ShoppingBag, badge: 0 },
    { section:"Shop", href: "/c/chat", label: "Chat with us", icon: MessageCircle, badge: 0 },
    { section:"Shop", href: "/c/requests", label: "My requests", icon: ClipboardList, badge: openRequests },
    { section:"Tools", href: "/office", label: "Office", icon: Briefcase, badge: 0 },
    { section:"Tools", href: "/scanner", label: "Scanner", icon: ScanLine, badge: 0 },
    { section:"Shop", href: "/p2p", label: "P2P market", icon: ArrowLeftRight, badge: 0 },
  ];
  const active = (h: string) => path === h || path.startsWith(h + "/");

  const footer = <>
      {cs.business.name !== "Your Company" && <div className="mb-2 truncate px-1 text-sm font-semibold">{cs.business.name}</div>}
      <div className="pb-2">
        {cs.me.verified
          ? <div className="flex items-center gap-2 rounded-[14px] bg-[var(--accent-soft)] px-3 py-2 text-[12.5px] font-semibold text-[var(--accent-strong)]"><BadgeCheck size={16} /> Verified · you can sell on P2P</div>
          : <Link href="/p2p/profile" className="flex items-start gap-2 rounded-[14px] bg-amber-500/15 px-3 py-2 text-[12.5px] text-amber-800 dark:text-amber-200"><ShieldAlert size={16} className="mt-0.5 shrink-0" /><span><strong>Not verified.</strong> You can buy; selling on P2P opens once our team verifies you.</span></Link>}
      </div>
      <div className="border-t border-[var(--border)] p-3">
        <StorageMeter />
        <div className="flex items-center gap-2.5">
          <Avatar name={cs.me.name} size={34} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13.5px] font-medium">{cs.me.name}</div>
            <div className="truncate text-[11.5px] text-[var(--muted)]">{cs.me.email}</div>
          </div>
          <DevicesButton className="rounded-full p-1.5 text-[var(--muted)] hover:bg-[var(--hover)]" />
          <button onClick={logout} title="Sign out" aria-label="Sign out" className="rounded-full p-1.5 text-[var(--muted)] hover:bg-[var(--hover)]"><LogOut size={17} /></button>
        </div>
        <div className="mt-2 flex items-center gap-1 border-t border-[var(--border)] pt-2">
          <TodoButton label className="px-2 py-1.5" />
          <div className="ml-auto"><ThemePicker /></div>
        </div>
      </div>
    </>;
  return (
    <div className="pp-shell flex h-dvh overflow-hidden">
      <TeamRail items={nav} active={active} footer={footer} drawer={drawer} close={()=>setDrawer(false)}/>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="glass-bar relative z-30 flex h-12 shrink-0 items-center gap-2 border-b border-[var(--border)] px-3 lg:hidden">
          <button onClick={() => setDrawer(true)} aria-label="Open menu" className="rounded-full p-1.5 text-[var(--muted)] hover:bg-[var(--hover)]">{drawer ? <X size={20} /> : <Menu size={20} />}</button>
          <span className="truncate text-sm font-medium">{nav.find((n) => active(n.href))?.label ?? (cs.business.name === "Your Company" ? "pingpingme" : cs.business.name)}</span>
        </header>
        <ReminderAlerts />
        <TodoAlerts />
        <main className="min-h-0 flex-1 overflow-y-auto">{children}</main>
      </div>
    </div>
  );
}
