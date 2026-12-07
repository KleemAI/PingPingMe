"use client";

/** Grey placeholder shapes shown on first load, laid out like the real screen so nothing jumps when data arrives. */

import { createContext, useContext } from "react";

// --active is a faint tint of the text colour, so the bones read well on the glass panels in light and dark mode;
// the pulse stops for people who prefer reduced motion
const tone = "bg-[var(--active)] animate-pulse motion-reduce:animate-none";

/** One placeholder block. Size and shape come from className (e.g. "h-3 w-24 rounded-full"). */
export function Bone({ className = "" }: { className?: string }) {
  return <div aria-hidden className={`${tone} ${className}`} />;
}

export function Circle({ size }: { size: number }) {
  return <div aria-hidden className={`${tone} shrink-0 rounded-full`} style={{ width: size, height: size }} />;
}

// set inside a skeleton, so a nested one (the thread inside the app shell) doesn't announce "Loading" twice
const Inside = createContext(false);

/** Wraps a skeleton so screen readers hear "Loading" once instead of a pile of empty boxes. */
export function SkeletonRoot({ className = "", children }: { className?: string; children: React.ReactNode }) {
  const nested = useContext(Inside);
  if (nested) return <div className={className}>{children}</div>;
  return (
    <Inside.Provider value>
      <div role="status" aria-busy="true" aria-label="Loading" className={className}>
        <span className="sr-only">Loading</span>
        {children}
      </div>
    </Inside.Provider>
  );
}

// varied widths look like real names and messages, not a grid of identical bars
const NAME_W = ["w-32", "w-24", "w-40", "w-28", "w-36", "w-20", "w-32", "w-28"];
const SUB_W = ["w-48", "w-56", "w-40", "w-52", "w-44", "w-60", "w-36", "w-48"];

/** A chat list row: avatar circle + name + last message, same padding as the real row in Chats. */
export function ChatRowSkeleton({ i = 0, avatar = 46, compact = false }: { i?: number; avatar?: number; compact?: boolean }) {
  return (
    <div className={`flex items-center gap-3 ${compact ? "px-2 py-1.5" : "px-3"}`}>
      <Circle size={avatar} />
      <div className={`min-w-0 flex-1 space-y-2 ${compact ? "" : "border-b border-[var(--border)] py-3"}`}>
        <div className="flex items-center justify-between gap-2">
          <Bone className={`h-3.5 rounded-full ${NAME_W[i % NAME_W.length]}`} />
          {!compact && <Bone className="h-2.5 w-9 rounded-full" />}
        </div>
        <Bone className={`h-3 max-w-full rounded-full ${SUB_W[i % SUB_W.length]}`} />
      </div>
    </div>
  );
}

/** A few chat rows as list items, for use inside an existing <ul>. */
export function ChatRowsSkeleton({ count = 7, avatar, compact }: { count?: number; avatar?: number; compact?: boolean }) {
  return (
    <li>
      {/* the status sits inside the item: a <ul> may only hold list items */}
      <div role="status" aria-busy="true" aria-label="Loading">
        <span className="sr-only">Loading</span>
        {Array.from({ length: count }, (_, i) => <ChatRowSkeleton key={i} i={i} avatar={avatar} compact={compact} />)}
      </div>
    </li>
  );
}

// left / right and widths alternate like a real back-and-forth
const BUBBLES: { right: boolean; w: string; h: string }[] = [
  { right: false, w: "w-52", h: "h-10" },
  { right: false, w: "w-36", h: "h-8" },
  { right: true, w: "w-60", h: "h-10" },
  { right: false, w: "w-64", h: "h-14" },
  { right: true, w: "w-40", h: "h-8" },
  { right: true, w: "w-56", h: "h-10" },
  { right: false, w: "w-44", h: "h-8" },
];

/** Message bubbles only (no header or composer), for a chat whose messages are still on the way. */
export function BubblesSkeleton({ className = "" }: { className?: string }) {
  return (
    <SkeletonRoot className={`chat-wallpaper flex min-h-0 flex-1 flex-col justify-end gap-2 overflow-hidden px-4 py-4 sm:px-[6%] ${className}`}>
      {BUBBLES.map((b, i) => (
        <div key={i} className={`flex ${b.right ? "justify-end" : "justify-start"}`}>
          <Bone className={`${b.w} ${b.h} max-w-[75%] rounded-[16px]`} />
        </div>
      ))}
    </SkeletonRoot>
  );
}

/** A whole open chat: header, bubbles and the message box. */
export function ThreadSkeleton() {
  return (
    <SkeletonRoot className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="glass-bar flex min-h-[60px] shrink-0 items-center gap-3 border-b border-[var(--border)] px-3 py-2">
        <Circle size={40} />
        <div className="flex-1 space-y-2">
          <Bone className="h-3.5 w-36 rounded-full" />
          <Bone className="h-3 w-24 rounded-full" />
        </div>
      </div>
      <BubblesSkeleton />
      <div className="glass-bar flex shrink-0 items-center gap-2 border-t border-[var(--border)] px-3 py-2.5">
        <Bone className="h-10 flex-1 rounded-[20px]" />
        <Circle size={40} />
      </div>
    </SkeletonRoot>
  );
}

/** The side menu: logo + business name, nav pills, and the "me" card at the bottom. */
function SidebarSkeleton({ items }: { items: number }) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2.5 px-4 py-4">
        <Bone className="h-9 w-9 shrink-0 rounded-[12px]" />
        <div className="space-y-2">
          <Bone className="h-3.5 w-28 rounded-full" />
          <Bone className="h-2.5 w-20 rounded-full" />
        </div>
      </div>
      <div className="flex-1 space-y-1.5 overflow-hidden px-2">
        {Array.from({ length: items }, (_, i) => (
          <div key={i} className="flex items-center gap-3 px-3.5 py-2">
            <Bone className="h-[18px] w-[18px] shrink-0 rounded-md" />
            <Bone className={`h-3 rounded-full ${NAME_W[i % NAME_W.length]}`} />
          </div>
        ))}
      </div>
      <div className="flex items-center gap-2.5 border-t border-[var(--border)] p-3">
        <Circle size={34} />
        <div className="flex-1 space-y-2">
          <Bone className="h-3 w-24 rounded-full" />
          <Bone className="h-2.5 w-16 rounded-full" />
        </div>
      </div>
    </div>
  );
}

/** Chat list column + open thread: the shape of the inboxes and Chats, the busiest screens. */
function ListAndThread() {
  return (
    <div className="flex h-full min-h-0">
      <div className="glass-bar flex w-full min-w-0 flex-col border-r border-[var(--border)] md:w-[360px] md:shrink-0">
        <div className="space-y-2 px-4 pt-4 pb-3">
          <Bone className="h-5 w-24 rounded-full" />
          <Bone className="h-3 w-48 rounded-full" />
        </div>
        <div className="px-3 pb-2"><Bone className="h-9 w-full rounded-[14px]" /></div>
        <div className="flex-1 overflow-hidden">
          {Array.from({ length: 9 }, (_, i) => <ChatRowSkeleton key={i} i={i} />)}
        </div>
      </div>
      <div className="hidden min-w-0 flex-1 md:flex"><ThreadSkeleton /></div>
    </div>
  );
}

/**
 * The side-menu shells (team and customer): sidebar on large screens, a top bar, then list + thread.
 * The team always has a top bar; the customer only gets one on phones (topBar="mobile").
 */
export function AppShellSkeleton({ navItems = 10, topBar = "always" }: { navItems?: number; topBar?: "always" | "mobile" }) {
  return (
    <SkeletonRoot className="flex h-dvh overflow-hidden">
      <aside className="glass-bar hidden w-60 shrink-0 border-r border-[var(--border)] lg:block"><SidebarSkeleton items={navItems} /></aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className={`glass-bar flex h-12 shrink-0 items-center gap-2 border-b border-[var(--border)] px-3 ${topBar === "mobile" ? "lg:hidden" : ""}`}>
          <Bone className="h-7 w-7 rounded-full lg:hidden" />
          <Bone className="h-3.5 w-28 rounded-full lg:hidden" />
          {topBar === "always" && (
            <div className="ml-auto flex items-center gap-2">
              <Bone className="h-7 w-7 rounded-full" />
              <Bone className="h-7 w-7 rounded-full" />
              <Bone className="h-7 w-7 rounded-full" />
            </div>
          )}
        </header>
        <div className="min-h-0 flex-1 overflow-hidden"><ListAndThread /></div>
      </div>
    </SkeletonRoot>
  );
}

/** Cards in a grid: the reseller's requests / orders and the P2P ads. */
function CardsSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="glass space-y-3 rounded-[20px] p-4">
          <div className="flex items-center gap-3">
            <Circle size={36} />
            <div className="flex-1 space-y-2">
              <Bone className={`h-3.5 rounded-full ${NAME_W[i % NAME_W.length]}`} />
              <Bone className="h-2.5 w-20 rounded-full" />
            </div>
          </div>
          <Bone className="h-3 w-full rounded-full" />
          <Bone className="h-3 w-2/3 rounded-full" />
          <div className="flex justify-between pt-1">
            <Bone className="h-6 w-20 rounded-full" />
            <Bone className="h-8 w-24 rounded-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** A slim top bar (logo, title, a few round buttons) centred at max-w-6xl, like the reseller portal and market bars. */
function TopBarSkeleton({ height }: { height: string }) {
  return (
    <div className={`mx-auto flex ${height} max-w-6xl items-center gap-3 px-4`}>
      <Bone className="h-9 w-9 shrink-0 rounded-[12px]" />
      {/* Title may shrink so the bar fits a 320px phone without sideways scroll. */}
      <div className="min-w-0 flex-1 space-y-2">
        <Bone className="h-3.5 w-32 max-w-full rounded-full" />
        <Bone className="h-2.5 w-20 max-w-full rounded-full" />
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-2">
        <Circle size={32} />
        <Bone className="h-8 w-8 rounded-full" />
        <Bone className="h-8 w-8 rounded-full" />
      </div>
    </div>
  );
}

/** Reseller portal: top bar with nav (a tab row on phones), then a page of request cards. */
export function PortalShellSkeleton() {
  return (
    <SkeletonRoot className="flex min-h-dvh flex-col">
      <div className="glass-bar border-b border-[var(--border)]">
        <TopBarSkeleton height="h-14" />
        <div className="flex gap-2 border-t border-[var(--border)] px-4 py-2.5 sm:hidden">
          {[0, 1, 2, 3].map((i) => <Bone key={i} className="h-4 flex-1 rounded-full" />)}
        </div>
      </div>
      <main className="mx-auto w-full max-w-6xl flex-1 space-y-4 p-4">
        <Bone className="h-7 w-48 rounded-full" />
        <CardsSkeleton />
      </main>
    </SkeletonRoot>
  );
}

/** The P2P tab bar + market page (title, buy/sell toggle, search, product chips, ad cards). */
export function P2PSkeleton() {
  return (
    <SkeletonRoot>
      <div className="glass-bar border-b border-[var(--border)]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-4 py-2">
          {["w-24", "w-24", "w-24", "w-20", "w-24"].map((w, i) => <Bone key={i} className={`h-10 rounded-full ${w}`} />)}
        </div>
      </div>
      <div className="mx-auto max-w-6xl space-y-5 px-4 py-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-2.5">
            <Bone className="h-8 w-48 rounded-full" />
            <Bone className="h-3.5 w-80 max-w-full rounded-full" />
          </div>
          <Bone className="h-12 w-56 rounded-full" />
        </div>
        <Bone className="h-12 w-full rounded-[14px]" />
        <div className="flex gap-2 overflow-hidden">
          {["w-20", "w-28", "w-24", "w-32", "w-24"].map((w, i) => <Bone key={i} className={`h-9 shrink-0 rounded-full ${w}`} />)}
        </div>
        <CardsSkeleton />
      </div>
    </SkeletonRoot>
  );
}

/** Market shell (resellers on P2P pages): the slim top bar, then the P2P page itself. */
export function MarketShellSkeleton() {
  return (
    <SkeletonRoot className="flex h-dvh flex-col overflow-hidden">
      <div className="glass-bar shrink-0 border-b border-[var(--border)]"><TopBarSkeleton height="h-[57px]" /></div>
      <div className="min-h-0 flex-1 overflow-hidden"><P2PSkeleton /></div>
    </SkeletonRoot>
  );
}
