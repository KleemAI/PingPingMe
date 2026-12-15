import Link from "next/link";
import { createContext, useEffect, useState, type ReactNode } from "react";
import { ChevronDown, PanelLeftClose, PanelLeftOpen, X, type LucideIcon } from "lucide-react";

export const WelcomeToolbar = createContext<((node: HTMLDivElement | null) => void) | null>(null);
export const OpenNavigation = createContext<(() => void) | null>(null);

export type Destination = { href:string; label:string; icon:LucideIcon; badge?:number; section?:string };

export function Brand() {
  return <span className="flex items-center gap-2.5 text-xl font-bold tracking-tight">
    <svg aria-hidden width="36" height="36" viewBox="0 0 40 40">
      <rect width="40" height="40" rx="13" fill="var(--accent-strong)"/>
      <path fill="var(--panel-solid)" d="M20 8c-7.7 0-13 4.6-13 11.2 0 3.1 1.5 6 4.2 8L10 33l7.6-3c9 1.2 15.4-4 15.4-10.8C33 12.6 27.6 8 20 8Z"/>
      {[14,20,26].map(cx=><circle key={cx} cx={cx} cy="19.5" r="1.9" fill="var(--accent-strong)"/>)}
    </svg>pingpingme
  </span>;
}

export default function TeamRail({items,active,footer,drawer,close,actions}:{
  items:Destination[]; active:(href:string)=>boolean; footer:ReactNode; actions?: ReactNode; drawer:boolean; close:()=>void;
}) {
  const [compact,setCompact] = useState(false);
  const [folded,setFolded] = useState<string[]>([]);
  useEffect(()=>{
    try {setCompact(localStorage.getItem("pingpingme-compact")==="1");} catch {}
  },[]);
  function toggle(){
    setCompact(!compact);
    try {localStorage.setItem("pingpingme-compact",compact?"0":"1");} catch {}
  }
  useEffect(()=>{
    if (!drawer) return;
    const onKey=(e:KeyboardEvent)=>{if(e.key==="Escape")close()};
    window.addEventListener("keydown",onKey);
    return ()=>window.removeEventListener("keydown",onKey);
  },[drawer,close]);
  const small = compact && !drawer;
  const sections = [...new Set(items.map(item=>item.section ?? ""))];
  const toggleTitle = compact ? "Expand sidebar" : "Collapse sidebar";
  function link({href,icon:Icon,label,badge}:Destination) {
    return <Link key={href} href={href} prefetch={false} title={label} aria-label={label}
      aria-current={active(href)?"page":undefined} onClick={close} className="pp-nav-item">
      <Icon size={19} strokeWidth={1.85}/>
      {!small && <span className="flex-1 truncate">{label}</span>}
      {!!badge && <span className="pp-count">{badge>99?"99+":badge}</span>}
    </Link>;
  }
  return <>
    {drawer && <button aria-label="Close navigation" onClick={close} className="fixed inset-0 z-40 bg-black/40 lg:hidden"/>}
    <nav aria-label="Main" data-compact={small} className={"pp-nav "+(drawer?"fixed inset-y-0 left-0 z-50 flex lg:relative":"hidden lg:flex")}>
      <div className="flex h-16 shrink-0 items-center justify-between px-1">
        {!small && <Brand/>}
        <button title={toggleTitle} aria-label={toggleTitle} onClick={toggle} className="pp-icon hidden lg:grid">{compact?<PanelLeftOpen size={18}/>:<PanelLeftClose size={18}/>}</button>
        <button aria-label="Close menu" className="pp-icon grid lg:hidden" onClick={close}><X size={19}/></button>
      </div>
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto pt-2">
        {sections.map(section=>{
          const links = items.filter(item=>(item.section??"")===section && item.href!=="/settings");
          const expanded = small || !folded.includes(section);
          return <div key={section}>
            {section && (small ? <hr className="my-3 border-[var(--border)]"/> :
              <button aria-expanded={expanded} onClick={()=>setFolded(expanded?[...folded,section]:folded.filter(s=>s!==section))}
                className="mt-3 flex h-9 w-full items-center justify-between px-3 text-[11px] font-semibold tracking-widest text-[var(--muted)] uppercase hover:text-[var(--text)]">
                {section}<ChevronDown size={14} className={expanded?"":"-rotate-90"}/>
              </button>)}
            {expanded && links.map(link)}
          </div>;
        })}
      </div>
      {actions}
      <div className="border-t border-[var(--border)] py-2">{items.filter(item=>item.href==="/settings").map(link)}</div>
      {!small && footer}
    </nav>
  </>;
}
