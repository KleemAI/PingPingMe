"use client";

import ThemePicker from "@/components/layout/ThemePicker";

import TeamRail from "./layout/TeamRail";
import { useState } from "react";
import { usePathname } from "next/navigation";
import { ClipboardList, MessagesSquare, Package, LogOut, Menu, Store, ArrowLeftRight, ShoppingBag } from "lucide-react";
import { logout, useReseller } from "@/lib/client/store";
import { DevicesButton } from "./LinkedDevices";

import { ReminderAlerts } from "./Reminders";
import { TodoAlerts, TodoButton } from "./Todo";
import { PortalShellSkeleton } from "./Skeleton";

export default function PortalShell({ children }: { children: React.ReactNode }) {
  const { rs, act } = useReseller();
  const path = usePathname();
  const [drawer,setDrawer]=useState(false);

  if (!rs) return <PortalShellSkeleton />;

  const needs = rs.requests.filter((r) => r.resellerId === rs.reseller.id && (r.resellerResponse === "pending" || r.resellerResponse === "clarification")).length;
  const activeOrders = rs.orders.filter((o) => ["confirmed", "in_progress"].includes(o.status)).length;
  const nav = [
    { href: "/portal/people", label: "Chats", icon: MessagesSquare, badge: 0, on: path.startsWith("/portal/people") },
    { href: "/portal", label: "My requests", icon: ClipboardList, badge: needs, on: path === "/portal" || (path.startsWith("/portal/") && !path.startsWith("/portal/orders") && !path.startsWith("/portal/products") && !path.startsWith("/portal/people")) },
    { href: "/portal/orders", label: "Orders", icon: Package, badge: activeOrders, on: path.startsWith("/portal/orders") },
    { href: "/portal/products", label: "My products", icon: ShoppingBag, badge: 0, on: path.startsWith("/portal/products") },
    { href: "/p2p", label: "P2P market", icon: ArrowLeftRight, badge: 0, on: false },
  ];

  return (
    <div className="pp-shell flex h-dvh overflow-hidden">
      <TeamRail items={nav} active={href=>!!nav.find(n=>n.href===href)?.on} drawer={drawer} close={()=>setDrawer(false)} footer={null}/>
      <div className="flex min-w-0 flex-1 flex-col">
      <header className="pp-top sticky top-0 z-20 shrink-0 border-b border-[var(--border)]">
        <div className="mx-auto flex min-h-16 max-w-[1440px] items-center gap-2 px-3 sm:px-5">
          <button onClick={()=>setDrawer(true)} aria-label="Open navigation" className="pp-icon grid lg:hidden"><Menu size={19}/></button>
          <span className="hidden lg:flex h-8 w-8 items-center justify-center rounded-[11px] bg-[var(--accent)] text-white shadow-[var(--pill-glow)]"><Store size={17} /></span>
          <div className="min-w-0">
            <div className="truncate text-[14.5px] font-bold">{rs.reseller.name}</div>
            <div className="text-[11px] text-[var(--muted)]">Reseller portal</div>
          </div>

          <div className="ml-auto flex items-center gap-1">
            <select aria-label="Availability" value={rs.reseller.availability} onChange={(e) => act("portal.availability", { availability: e.target.value }, "Availability updated")}
              className="hidden min-h-10 rounded-xl border border-[var(--border-strong)] bg-[var(--input)] px-3 py-1 text-[12.5px] outline-none focus:border-[var(--accent)] md:block" title="Your availability">
              <option value="available">🟢 Available</option><option value="busy">🟡 Busy</option><option value="unavailable">⚪ Unavailable</option>
            </select>
            <TodoButton />
            <ThemePicker />
            <DevicesButton />
            <button onClick={logout} title="Sign out" className="rounded-full p-2 text-[var(--muted)] hover:bg-[var(--hover)]"><LogOut size={17} /></button>
          </div>
        </div>

      </header>
      <ReminderAlerts />
      <TodoAlerts />
      <main className="min-h-0 flex-1 overflow-y-auto">{path.startsWith("/portal/people") ? children : <div className="mx-auto w-full max-w-6xl">{children}</div>}</main>
      </div>
    </div>
  );
}
