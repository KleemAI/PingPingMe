"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowLeftRight, BadgeCheck, Briefcase, ClipboardList, LogOut, Menu, MessageCircle, MessagesSquare, Moon, ScanLine, ShieldAlert, ShoppingBag, Sun, X } from "lucide-react";
import { logout, useStore } from "@/lib/client/store";
import { DevicesButton } from "./LinkedDevices";
import { usePersonalChats } from "./People";
import type { CustomerState } from "@/lib/types";
import { useDark } from "./TeamShell";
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
  const { dark, toggle } = useDark();
  const [drawer, setDrawer] = useState(false);
  useEffect(() => setDrawer(false), [path]);

  if (!state || state.scope !== "customer") {
    return <AppShellSkeleton navItems={7} topBar="mobile" />;
  }
  const cs = state as CustomerState;
  const openRequests = cs.requests.filter((r) => !["completed", "cancelled"].includes(r.status)).length;
  const nav = [
    { href: "/c/products", label: "Products & services", icon: ShoppingBag, badge: 0 },
    { href: "/c/chat", label: "Chat with us", icon: MessageCircle, badge: 0 },
    { href: "/c/people", label: "Chats", icon: MessagesSquare, badge: pmUnread },
    { href: "/c/requests", label: "My requests", icon: ClipboardList, badge: openRequests },
    { href: "/office", label: "Office", icon: Briefcase, badge: 0 },
    { href: "/scanner", label: "Scanner", icon: ScanLine, badge: 0 },
    { href: "/p2p", label: "P2P market", icon: ArrowLeftRight, badge: 0 },
  ];
  const active = (h: string) => path === h || path.startsWith(h + "/");

  const sidebar = (
    <nav className="flex h-full flex-col" aria-label="Main menu">
      <div className="flex items-center gap-2.5 px-4 py-4">
        <span className="flex h-9 w-9 items-center justify-center rounded-[12px] bg-[var(--accent)] text-white shadow-[var(--pill-glow)]"><MessagesSquare size={19} /></span>
        <div className="min-w-0">
          <div className="truncate text-[15px] font-bold">{cs.business.name}</div>
          <div className="text-[11.5px] text-[var(--muted)]">Customer account</div>
        </div>
      </div>
      <div className="scroll-thin flex-1 space-y-0.5 overflow-y-auto px-2">
        {nav.map(({ href, label, icon: Icon, badge }) => (
          <Link key={href} href={href} aria-current={active(href) ? "page" : undefined}
            className={`flex items-center gap-3 rounded-full px-3.5 py-2 text-[14px] transition ${active(href) ? "bg-[var(--active)] font-semibold text-[var(--text)]" : "text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)]"}`}>
            <Icon size={18} />
            <span className="flex-1">{label}</span>
            {!!badge && <span className="min-w-[20px] rounded-full bg-[var(--accent)] px-1.5 text-center text-[11px] font-semibold leading-5 text-white">{badge}</span>}
          </Link>
        ))}
      </div>
      <div className="px-3 pb-2">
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
          <button onClick={toggle} title="Theme" aria-label="Toggle theme" className="ml-auto rounded-full p-1.5 text-[var(--muted)] hover:bg-[var(--hover)]">{dark ? <Sun size={17} /> : <Moon size={17} />}</button>
        </div>
      </div>
    </nav>
  );

  return (
    <div className="flex h-dvh overflow-hidden">
      <aside className="glass-bar hidden w-60 shrink-0 border-r border-[var(--border)] lg:block">{sidebar}</aside>
      {drawer && (
        <div className="fixed inset-0 z-40 bg-black/50 backdrop-blur-[2px] lg:hidden" onClick={() => setDrawer(false)}>
          <aside className="animate-slide h-full w-64 border-r border-[var(--border)] bg-[var(--panel-solid)] shadow-2xl" onClick={(e) => e.stopPropagation()}>{sidebar}</aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="glass-bar relative z-30 flex h-12 shrink-0 items-center gap-2 border-b border-[var(--border)] px-3 lg:hidden">
          <button onClick={() => setDrawer(true)} aria-label="Open menu" className="rounded-full p-1.5 text-[var(--muted)] hover:bg-[var(--hover)]">{drawer ? <X size={20} /> : <Menu size={20} />}</button>
          <span className="truncate text-sm font-medium">{nav.find((n) => active(n.href))?.label ?? cs.business.name}</span>
        </header>
        <ReminderAlerts />
        <TodoAlerts />
        <main className="min-h-0 flex-1 overflow-y-auto">{children}</main>
      </div>
    </div>
  );
}
