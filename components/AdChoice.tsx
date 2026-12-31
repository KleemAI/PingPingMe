"use client";

import {useEffect,useRef} from "react";
import {AdReady,generalCopy,options,personalCopy,privacyCopy,useAdChoice} from "@/mobile/src/shared/adChoice";

export function AdChoice({user,children}:{user?:string;children:React.ReactNode}){
  const choice=useAdChoice(user,fetch);
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const el=dialog.current;
    if(choice.visible)el?.showModal();
    return ()=>el?.close();
  },[choice.visible]);
  return <AdReady.Provider value={choice.ready}>
    {children}
    {choice.visible&&<dialog ref={dialog} className="m-auto w-[92%] max-w-md rounded-3xl bg-[var(--panel)] p-6 text-[var(--text)] shadow-xl backdrop:bg-black/50"
      aria-labelledby="ad-choice-title" onCancel={e=>{e.preventDefault();if(!choice.busy)choice.later();}}>
      <div className="space-y-4 text-sm leading-relaxed">
        <h2 id="ad-choice-title" className="text-xl font-semibold">Choose the ads you see</h2>
        <p>{generalCopy}</p><p>{personalCopy}</p><p className="text-[var(--muted)]">{privacyCopy}</p>
        {choice.failed&&<p role="alert">Couldn’t save your choice. Retry or decide later.</p>}
        {options.map(o=><button key={o.id} type="button" disabled={choice.busy} onClick={()=>choice.choose(o.id)}
          className="block w-full rounded-xl border border-[var(--border-strong)] p-3 font-semibold hover:bg-[var(--hover)]">{o.label}</button>)}
        <button type="button" className="w-full p-2" disabled={choice.busy} onClick={choice.later}>Decide later</button>
      </div>
    </dialog>}
  </AdReady.Provider>;
}
