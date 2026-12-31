"use client";

import { Suspense, useCallback } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import AdsManager from "@/mobile/src/shared/AdsManager";
import { advertising, promotionFor, resetInterests, type Manage } from "@/mobile/src/shared/advertising";
import { useP2P } from "@/lib/p2p/store";

const manage:Manage=async(action,body)=>{
  const result=await advertising(fetch,action,body);
  if(action==="preferences"||action==="activity")resetInterests();
  return JSON.stringify(result);
};
async function openUrl(url:string) {
  if(new URL(url).protocol==="https:")window.open(url,"_blank","noopener,noreferrer");
}
async function exportReport(csv:string){
  const a=document.createElement("a");
  a.href=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
  a.download="campaigns.csv";
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}

export default function AdvertisingPage(){
  return <Suspense fallback={<p>Loading Ads Manager…</p>}><Manager/></Suspense>;
}

function Manager(){
  const {s}=useP2P();
  const router=useRouter();
  const params=useSearchParams();
  const id=params.get("product");
  const example=process.env.NODE_ENV==="development" && !id && params.get("example")==="inr";
  const go=useCallback(async (target:string)=>{
    if(target==="products") router.push("/p2p/ads");
    else if(target==="campaigns") router.replace("/p2p/advertising");
    else if(/^[\w-]{1,40}$/.test(target)) router.push("/p2p/trade/"+target);
  },[router]);
  const promotion=id ? promotionFor(s.ads.find(a=>a.id===id),s.meId) : undefined;
  const privacy=params.get("privacy")==="1";
  return <AdsManager privacy={privacy} example={example} key={s.meId+":"+id+":"+example+":"+privacy} promotion={promotion} go={go} manage={manage} openUrl={openUrl} exportReport={exportReport}/>;
}
