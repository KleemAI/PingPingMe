"use client";

import ThemePicker from "@/components/layout/ThemePicker";

import Link from "next/link";
import { LogOut, MessagesSquare, Moon, Sun, LayoutDashboard, BadgeCheck, ShieldAlert } from "lucide-react";
import { logout, StoreProvider, useStore } from "@/lib/client/store";
import { DevicesButton } from "@/components/LinkedDevices";
import TeamShell from "@/components/TeamShell";
import CustomerShell from "@/components/CustomerShell";
import { Avatar } from "@/components/ui";
import { ReminderAlerts } from "@/components/Reminders";
import { TodoAlerts, TodoButton } from "@/components/Todo";
import { MarketShellSkeleton } from "@/components/Skeleton";

/** Slim top bar for customers and resellers on the P2P market (no side menu). */
function MarketShell({ children }: { children: React.ReactNode }) {
  const { state } = useStore();

  if (!state) {
    return <MarketShellSkeleton />;
  }
  const me = state.me;
  const customer = state.scope === "customer";
  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      <header className="glass-bar relative z-30 shrink-0 border-b border-[var(--border)]">
        <div className="mx-auto flex max-w-6xl items-center gap-1 px-2 py-2 sm:gap-3 sm:px-4">
          <span className="flex h-9 w-9 items-center justify-center rounded-[12px] bg-[var(--accent)] text-white shadow-[var(--pill-glow)]"><MessagesSquare size={19} /></span>
          <span className="hidden text-base font-semibold lg:inline">pingpingme</span>
          {state.scope === "reseller" && (
            <Link href="/portal" className="flex items-center gap-1.5 rounded-xl px-2 py-1.5 text-[13px] text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)]"><LayoutDashboard size={15} /> Reseller portal</Link>
          )}
          <div className="ml-auto flex items-center gap-1">
            {customer && (me.verified
              ? <span className="hidden items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-[12px] font-semibold text-[var(--accent-strong)] sm:flex"><BadgeCheck size={14} /> Verified</span>
              : <span className="hidden items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-1 text-[12px] font-semibold text-amber-700 dark:text-amber-300 sm:flex"><ShieldAlert size={14} /> Not verified</span>)}
            <Avatar name={me.name} size={32} />
            <span className="hidden max-w-[160px] truncate text-[13.5px] font-medium sm:inline">{me.name}</span>
            <TodoButton />
            <ThemePicker />
            <DevicesButton />
            <button onClick={logout} title="Sign out" aria-label="Sign out" className="rounded-full p-2 text-[var(--muted)] hover:bg-[var(--hover)]"><LogOut size={17} /></button>
          </div>
        </div>
      </header>
      <ReminderAlerts />
      <TodoAlerts />
      <main className="min-h-0 flex-1 overflow-y-auto">{children}</main>
    </div>
  );
}

/** Team members keep their usual side menu; customers get their own side menu; resellers get a slim top bar on P2P pages. */
function ShellFor({ children }: { children: React.ReactNode }) {
  const { state } = useStore();
  if (state?.scope === "team") return <TeamShell>{children}</TeamShell>;
  if (state?.scope === "customer") return <CustomerShell>{children}</CustomerShell>;
  return <MarketShell>{children}</MarketShell>;
}

const SCOPES = ["team", "reseller", "customer"] as const;

export default function MarketLayout({ children }: { children: React.ReactNode }) {
  return (
    <StoreProvider expect={[...SCOPES]}>
      <ShellFor>{children}</ShellFor>
    </StoreProvider>
  );
}
