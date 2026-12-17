"use client";

import { openMessage, useE2E } from "@/lib/client/e2e";
import { alertTracker, bannerPreview, incomingMessages, type MessageAlert } from "@/mobile/src/shared/messageAlerts";
import { plain } from "@/lib/chatFormat";
import { countInboxes } from "@/lib/chatList";
import { usePersonalChats } from "./People";
import { useChatPrefs } from "./ChatFolders";
import ThemePicker from "@/components/layout/ThemePicker";

import { createPortal } from "react-dom";
import TeamRail, { OpenNavigation, WelcomeToolbar, type Destination } from "./layout/TeamRail";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import {
  Phone, LayoutDashboard, MessageCircle, Building2, Store, ClipboardList, Package, Scale, Settings, LogOut, Bell, Menu, X, Search,
  AlertTriangle, Clock, Send, UserCheck, ShoppingBag, Briefcase, ScanLine,
} from "lucide-react";
import { logout, useTeam } from "@/lib/client/store";
import { DevicesButton } from "./LinkedDevices";
import { isBlockedConv, overview, relative } from "@/lib/format";
import { Avatar, Modal } from "./ui";
import { ReminderAlerts } from "./Reminders";
import { TodoAlerts, TodoButton } from "./Todo";
import { StorageMeter } from "./Storage";
import { AppShellSkeleton } from "./Skeleton";


export default function TeamShell({ children }: { children: React.ReactNode }) {
  const { team, now, act } = useTeam();
  const path = usePathname();

  const [toolbar,setToolbar] = useState<HTMLDivElement | null>(null);
  const [wide,setWide] = useState(false);
  useEffect(()=>{
    const media = window.matchMedia("(min-width: 48rem)");
    const sync = () => setWide(media.matches);
    sync();
    media.addEventListener("change",sync);
    return () => media.removeEventListener("change",sync);
  },[]);
  const [drawer, setDrawer] = useState(false);

  const [jump,setJump] = useState(false);
  const [query,setQuery] = useState("");
  useEffect(()=>{
    function shortcuts(e:KeyboardEvent){
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==="k") {
        e.preventDefault();
        setQuery(""); setJump(true);
      }
    }
    window.addEventListener("keydown",shortcuts);
    return ()=>window.removeEventListener("keydown",shortcuts);
  },[]);
  const [bell, setBell] = useState(false);

  useEffect(() => { setDrawer(false); setBell(false); }, [path]);

  const o = useMemo(() => (team ? overview(team.db, now, team.me.id) : null), [team, now]);

  const { chats, groups, unread: personalUnread } = usePersonalChats();
  const ix = useChatPrefs();
  const counts = team ? countInboxes(ix, team.db, chats, groups) : null;

  // Browser notification + tab title when new customer messages arrive
  const unreadTotal = team ? personalUnread + team.db.conversations.reduce((n, c) => n + (isBlockedConv(team.db, c.contactId) ? 0 : c.unread), 0) : 0;
  const {me: device} = useE2E(team?.me.id, []);
  const [notice,setNotice] = useState<MessageAlert>();
  const track = useMemo(alertTracker,[team?.me.id]);
  useEffect(() => {
    document.title = unreadTotal ? `(${unreadTotal}) pingpingme` : "pingpingme";
  }, [unreadTotal]);
  useEffect(() => {
    if (!team || !chats) return;
    const messages = incomingMessages(team,chats,groups);
    const params = new URLSearchParams(location.search);
    const current = path.startsWith("/inbox/") && !document.hidden
      ? [...messages.values()].find(m => {
          const [key,value] = m.webPath?.split("?")[1]?.split("=") ?? [];
          return key && params.get(key) === decodeURIComponent(value);
        }) : undefined;
    const next = track(messages,current?.path ?? "");
    if (!team.db.settings.notifications.newMessage || !next?.webPath) return;
    if (document.hidden && typeof Notification !== "undefined" && Notification.permission === "granted") {
      try {
        const popup = new Notification(next.name,{body:plain(next.preview),tag:next.key});
        popup.onclick = () => {popup.close(); window.focus(); location.assign(next.webPath!);};
        return;
      } catch { /* use the in-app banner */ }
    }
    setNotice(next);
  },[team,chats,groups,path,track]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(()=>setNotice(undefined),6000);
    return () => clearTimeout(timer);
  },[notice]);

  if (!team || !o) {
    return <AppShellSkeleton navItems={13} />;
  }

  const db = team.db;
  const contactType = (id: string) => db.contacts.find((c) => c.id === id)?.type;
  const nav:Destination[] = [
    { href:"/inbox/customer", label:"Chats", icon:MessageCircle, badge:counts ? counts.chats : 0 },
    { href:"/calls", label:"Calls", icon:Phone },
    { href:"/p2p", label:"Market", icon:Store },
    { section:"Work", href:"/", label:"Overview", icon:LayoutDashboard },
    { section:"Work", href:"/requests", label:"Requests", icon:ClipboardList, badge:o.quotesToReview.length + o.resellerOverdue.length },
    { section:"Work", href:"/orders", label:"Orders", icon:Package },
    { section:"Work", href:"/customers", label:"Customers", icon:UserCheck, badge:(db.customers??[]).filter(c=>!c.verified).length },
    { section:"Work", href:"/resellers", label:"Resellers", icon:Building2 },
    { section:"Work", href:"/catalog", label:"Catalog", icon:ShoppingBag, badge:(db.products??[]).filter(p=>p.status==="pending").length },
    { section:"Work", href:"/mediation", label:"Mediation", icon:Scale, badge:o.openCases.length },
    { section:"Tools", href:"/office", label:"Office", icon:Briefcase },
    { section:"Tools", href:"/scanner", label:"Scanner", icon:ScanLine },
    { href:"/settings", label:"Settings", icon:Settings },
  ];
  const active = (h:string) => h==="/inbox/customer" ? path.startsWith("/inbox/") || path.startsWith("/people") : h==="/" ? path==="/" : path===h || path.startsWith(h+"/");
  const matches = nav.filter(n=>(n.label+" "+(n.section??"")).toLowerCase().includes(query.trim().toLowerCase()));
  type Alert = { key: string; icon: typeof Bell; text: string; href: string; tone: string; reminder?: string; due?: number };
  const alerts: Alert[] = [
    ...o.failedSends.map((m) => ({ key: m.id, icon: Send, text: `Failed send to ${db.contacts.find((c) => c.id === db.conversations.find((x) => x.id === m.conversationId)?.contactId)?.name}`, href: `/inbox/${contactType(db.conversations.find((x) => x.id === m.conversationId)?.contactId ?? "") ?? "customer"}?c=${m.conversationId}`, tone: "text-rose-500" })),
    ...o.unanswered.map((c) => ({ key: c.id, icon: MessageCircle, text: `${db.contacts.find((x) => x.id === c.contactId)?.name} is waiting for a reply`, href: `/inbox/${contactType(c.contactId)}?c=${c.id}`, tone: "text-amber-500" })),
    ...o.resellerOverdue.map((r) => ({ key: r.id, icon: Clock, text: `${r.ref}: reseller response overdue`, href: `/requests/${r.id}`, tone: "text-rose-500" })),
    ...o.overdueCases.map((c) => ({ key: c.id, icon: AlertTriangle, text: `${c.ref} past target response`, href: `/mediation?case=${c.id}`, tone: "text-rose-500" })),
    ...o.dueReminders.map((r) => ({ key: r.id, icon: Bell, text: `Reminder: ${r.text}`, href: r.entity === "request" ? `/requests/${r.entityId}` : r.entity === "case" ? `/mediation?case=${r.entityId}` : r.entity === "order" ? "/orders" : `/inbox/${contactType(db.conversations.find((c) => c.id === r.entityId)?.contactId ?? "") ?? "customer"}?c=${r.entityId}`, tone: "text-sky-500", reminder: r.id, due: r.dueAt })),
  ];

  const inbox = path.startsWith("/inbox/");
  const inSidebar = inbox && !(wide && toolbar);
  const actions = (
          <div className={inSidebar ? "pp-chat-actions" : "ml-auto flex items-center gap-1"}>
            <button aria-label="Find a page" title="Find a page (Ctrl+K)" onClick={()=>{setDrawer(false);setQuery("");setJump(true)}} className="mr-2 flex h-9 items-center gap-2 rounded-xl bg-[var(--panel-2)] px-3 text-[13px] text-[var(--muted)] hover:text-[var(--text)]">
              <Search size={16}/>{!inSidebar && <><span className="hidden md:inline">Go to</span><kbd className="hidden rounded-md border border-[var(--border)] bg-[var(--panel-solid)] px-1.5 text-xs md:inline">Ctrl K</kbd></>}
            </button>
            <ThemePicker />
            <TodoButton />
            <div className="relative">
              <button onClick={() => setBell((b) => !b)} className="relative rounded-full p-2 text-[var(--muted)] hover:bg-[var(--hover)]" title="Alerts">
                <Bell size={19} />
                {alerts.length > 0 && <span className="absolute top-0.5 right-0.5 min-w-[17px] rounded-full bg-[var(--danger)] px-1 text-center text-[10px] font-bold leading-[17px] text-white">{alerts.length}</span>}
              </button>
              {bell && (
                <div className={(inSidebar ? "fixed bottom-20 left-3 max-h-[75dvh] overflow-y-auto" : "absolute right-0 mt-1 overflow-hidden") + " animate-pop z-50 w-[min(92vw,360px)] rounded-[20px] border border-[var(--border)] bg-[var(--panel-solid)] shadow-xl"}>
                  <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-2.5 text-sm font-semibold">
                    Needs attention
                    <button className="order-last p-1" aria-label="Close alerts" onClick={()=>setBell(false)}><X size={17}/></button>
                    {typeof Notification !== "undefined" && Notification.permission === "default" && (
                      <button onClick={() => Notification.requestPermission()} className="text-xs font-medium text-[var(--accent)]">Enable desktop alerts</button>
                    )}
                  </div>
                  <div className="scroll-thin max-h-96 overflow-y-auto">
                    {alerts.length === 0 && <p className="px-4 py-8 text-center text-sm text-[var(--muted)]">All caught up 🎉</p>}
                    {alerts.map((a) => (
                      <div key={a.key} className="flex items-start gap-3 border-b border-[var(--border)] px-4 py-2.5 last:border-0 hover:bg-[var(--hover)]">
                        <a.icon size={16} className={`mt-0.5 shrink-0 ${a.tone}`} />
                        <Link href={a.href} className="min-w-0 flex-1 text-[13px]">
                          {a.text}
                          {a.due && <span className="block text-[11.5px] text-[var(--muted)]">due {relative(a.due, now)}</span>}
                        </Link>
                        {a.reminder && <button onClick={() => act("reminder.done", { id: a.reminder }, "Reminder done")} className="text-[11.5px] font-medium text-[var(--accent)]">Done</button>}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
  );
  const footer = (
      <div className="border-t border-[var(--border)] py-3">
        <StorageMeter />
        <div className="flex items-center gap-2.5">
          <Avatar name={team.me.name} size={34} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13.5px] font-medium">{team.me.name}</div>
            <div className="truncate text-[11.5px] text-[var(--muted)]">{team.me.role === "admin" ? "Owner / admin" : "Operations agent"}</div>
          </div>
          <DevicesButton className="rounded-full p-1.5 text-[var(--muted)] hover:bg-[var(--hover)]" />
          <button onClick={logout} title="Sign out" className="rounded-full p-1.5 text-[var(--muted)] hover:bg-[var(--hover)]"><LogOut size={17} /></button>
        </div>
      </div>
  );

  return (
    <div className="pp-shell flex h-dvh overflow-hidden">
      {notice?.webPath && <div role="status" className="fixed top-4 right-3 left-3 z-[95] mx-auto flex max-w-sm items-center rounded-[22px] border border-[var(--border)] bg-[var(--panel-solid)] shadow-xl md:left-auto md:w-96">
        <Link href={notice.webPath} onClick={()=>setNotice(undefined)} className="flex min-w-0 flex-1 items-center gap-3 p-3">
          <span className="relative shrink-0">
            <Avatar name={notice.name} photo={notice.photo} group={notice.key.startsWith("group:")} size={48}/>
            <span className="absolute -right-1 -bottom-1 rounded-full border-2 border-[var(--panel-solid)] bg-[var(--primary)] p-1 text-[var(--on-primary)]"><MessageCircle size={12}/></span>
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2"><strong className="flex-1 truncate">{notice.name}</strong><span className="text-xs text-[var(--muted)]">{new Date(notice.at).toLocaleTimeString(undefined,{hour:"numeric",minute:"2-digit"})}</span></span>
            <span className="line-clamp-2 text-sm break-words text-[var(--muted)]">{plain(bannerPreview(notice, chats, groups, (id, envelope) => openMessage(id, envelope, device)))}</span>
          </span>
        </Link>
        <button aria-label="Dismiss notification" onClick={()=>setNotice(undefined)} className="grid size-11 place-items-center text-[var(--muted)]"><X size={18}/></button>
      </div>}
      {inbox && wide && toolbar && createPortal(actions,toolbar)}
      <TeamRail actions={inSidebar ? actions : undefined} items={nav} active={active} footer={footer} drawer={drawer} close={()=>setDrawer(false)}/>
      <Modal open={jump} onClose={()=>setJump(false)} title="Go to">
        <input autoFocus aria-label="Find a page" placeholder="Find a page…" value={query} onChange={e=>setQuery(e.target.value)}
          onKeyDown={e=>{if(e.key==="Enter")document.getElementById("pp-first-result")?.click()}}
          className="mb-3 min-h-12 w-full rounded-xl border border-[var(--border)] bg-[var(--panel-2)] px-4"/>
        {matches.map(({href,label,icon:Icon},i)=><Link key={href} href={href} id={i===0?"pp-first-result":undefined} onClick={()=>setJump(false)} className="pp-nav-item"><Icon size={18}/>{label}</Link>)}
        {!matches.length && <p className="p-4 text-center text-sm text-[var(--muted)]">No pages found</p>}
      </Modal>
      <div className="flex min-w-0 flex-1 flex-col">
        {!inbox && <header className="pp-top relative z-30 flex h-16 shrink-0 items-center gap-2 border-b border-[var(--border)] px-3">
          <button aria-label="Open navigation" onClick={() => setDrawer(true)} className="rounded-full p-1.5 text-[var(--muted)] hover:bg-[var(--hover)] lg:hidden">{drawer ? <X size={20} /> : <Menu size={20} />}</button>
          <span className="truncate text-sm font-medium lg:hidden">{nav.find((n) => active(n.href))?.label}</span>
          {db.settings.business.name !== "Your Company" && <span className="hidden min-w-0 items-center gap-2 px-2 text-sm font-semibold lg:flex"><Building2 size={17} className="text-[var(--muted)]"/><span className="truncate">{db.settings.business.name}</span></span>}
          {actions}
        </header>}
        <ReminderAlerts />
        <TodoAlerts />
        <main className="min-h-0 flex-1 overflow-y-auto"><OpenNavigation.Provider value={()=>setDrawer(true)}><WelcomeToolbar.Provider value={setToolbar}>{children}</WelcomeToolbar.Provider></OpenNavigation.Provider></main>
      </div>
    </div>
  );
}
