"use client";

import { AdReady } from "@/mobile/src/shared/adChoice";
import { useContext,useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useStore } from "@/lib/client/store";
import { coverListings,controls,feedback,type Control,adDetails, chatAdInfo, chatAdText, productPath, viewTimer,recordAdView, requestAd, type ServedAd, type SponsoredProps } from "@/mobile/src/shared/advertising";
import styles from "./Sponsored.module.css";
import { ArrowRight, ArrowUpRight, Megaphone, Play, Store, X } from "lucide-react";

export default function Sponsored({slot,onPromotion,context,currentProduct}:SponsoredProps){
  const ready=useContext(AdReady);
  const {state}=useStore();
  const userId=state?.me.id;
  const [item,setItem]=useState<ServedAd|null>(null);
  useEffect(()=>{
    setItem(null);
    onPromotion?.(null);
    if(!userId||!ready||context==="")return;
    let active=true;
    const timer=setTimeout(()=>{
      void requestAd(fetch,userId,slot,window.matchMedia("(pointer:coarse)").matches?"mobile":"desktop",undefined,context)
        .then(ad=>{if(active&&(!currentProduct||ad?.product?.id!==currentProduct))setItem(ad);}).catch(()=>{});
    },context?400:0);
    return ()=>{active=false;clearTimeout(timer);};
  },[slot,userId,onPromotion,ready,context,currentProduct]);
  return item?<Creative context={context} key={item.id} ad={item} slot={slot} onPromotion={onPromotion} close={()=>setItem(null)}/>:null;
}

function Creative({ad,slot,onPromotion,close,context}:SponsoredProps & {ad:ServedAd;close:()=>void}){
  const [preview,setPreview]=useState(false);
  const full=(slot==="market"&&!context&&!ad.preview)||preview;
  useEffect(()=>full?coverListings():undefined,[full]);
  const [explaining,setExplaining]=useState(false);
  const video=ad.format==="video";
  const {title,detail,action}=adDetails(ad);
  const ref=useRef<HTMLDivElement>(null);
  const dialog=useRef<HTMLDialogElement>(null);
  const recordClick=useRef<(()=>void)|null>(null);
  const [loaded,setLoaded]=useState(false);
  useEffect(()=>{
    if(!loaded)return;
    const el=ref.current,modal=dialog.current;
    if(!el)return;
    if(full&&!modal?.open)modal?.showModal();
    let percent=0;
    const sample=viewTimer(ad.format==="video",proof=>{
      if(!recordClick.current)recordClick.current=recordAdView(fetch,ad,onPromotion,proof);
    });
    const record=()=>sample(document.hidden?0:percent);
    const observer=new IntersectionObserver(entries=>{
      for(const entry of entries){
        percent=entry.isIntersecting?entry.intersectionRatio*100:0;
        record();
      }
    },{threshold:[0,.5,1]});
    const timer=setInterval(record,150);
    observer.observe(el);
    document.addEventListener("visibilitychange",record);
    return ()=>{clearInterval(timer);observer.disconnect();document.removeEventListener("visibilitychange",record);modal?.close();};
  },[full,loaded,ad,onPromotion]);
  function click(){
    recordClick.current?.();
  }
  function destination(children:React.ReactNode,className:string){
    return ad.product
      ? <Link href={productPath(ad.product)} rel="sponsored" className={className} onClick={()=>{click();close();}}>{children}</Link>
      : <a href={ad.url} className={className} onClick={click} referrerPolicy="no-referrer" target="_blank" rel="noopener noreferrer sponsored">{children}</a>;
  }
  const arrow=ad.product?<ArrowRight aria-hidden size={full?21:16}/>:<ArrowUpRight aria-hidden size={full?21:16}/>;
  const media=video
    ? <video src={ad.assetUrl} preload="auto" controls={full} playsInline onLoadedData={()=>setLoaded(true)} onError={close}/>
    : <img src={ad.assetUrl} referrerPolicy="no-referrer" alt="" onLoad={()=>setLoaded(true)} onError={close}/>;
  const label=<span className={styles.label}><Megaphone aria-hidden size={15}/>{ad.preview?"Advertiser preview":"Sponsored"}</span>;

  const [messageText,notify]=useState("");
  const options=(Object.keys(controls) as Control[]).filter(k=>ad.preview?k==="why"||k==="hide":k!=="similar"||!!ad.topic);
  async function choose(k:Control){
    if(k==="why"){notify((ad.preview?"Free preview. No analytics.":chatAdInfo)+" "+(ad.why??""));return;}
    try{
      if(!ad.preview&&!await feedback(fetch,ad,k))throw Error();
      if(k==="similar"&&ad.topic){location.assign("/p2p?similar="+encodeURIComponent(ad.topic));}
      if(k==="interested"){notify("Feedback saved. Automatic matching uses it when enabled.");return;}
      if(k==="report"||k==="privateMedia")window.alert("Ad reported");
      onPromotion?.(null);close();
    }catch{notify("Could not save feedback. Try again.");}
  }
  const dismiss=()=>{
    if(preview){setPreview(false);return;}
    if(!explaining&&!video)void feedback(fetch,ad,"skip").catch(()=>{});
    close();
  };
  const menu=explaining&&<div className="grid max-h-[50vh] overflow-auto rounded-xl bg-white p-3 text-sm text-slate-900 shadow-xl">
    {messageText&&<p role="status" className="p-2">{messageText}</p>}
    {options.map(k=><button type="button" key={k} className="rounded-lg p-2 text-left hover:bg-indigo-50" onClick={()=>{
      if(k!=="reset"||window.confirm("Clear learned scores, recent items and hidden ads?"))void choose(k);
    }}>{controls[k]}</button>)}
  </div>;
  if(!full){
    const {headline,message}=chatAdText(ad);
    return <div ref={ref} className={styles.banner} hidden={!loaded}>
      <div className={styles.bannerTop}>
        <div className={styles.bannerBody}>
          <div className={styles.heading}>
            <span className={styles.ad}>{ad.preview?"Advertiser preview":"Ad"}</span>
            <strong>{headline}</strong>
            <button type="button" className={styles.about} aria-label="Ad options" aria-expanded={explaining}
              onClick={()=>setExplaining(v=>!v)}>•••</button>
          </div>
          {destination(<><span className="sr-only">Ad · {headline}. </span>{message} <span>{action} {ad.product?"→":"↗"}</span></>,styles.bannerLink)}
        </div>
        {video ? <button className={styles.thumb} type="button" aria-label="Play sponsored video" onClick={()=>setPreview(true)}>
          {media}<Play aria-hidden size={18} fill="currentColor"/>
        </button> : <div className={styles.thumb}>{media}</div>}
      </div>
      {menu}
    </div>;
  }

  return <dialog ref={dialog} aria-label={ad.preview?"Advertiser preview":"Sponsored offer"} onCancel={dismiss} className={styles.dialog}>
    <div ref={ref} className={styles.screen}>
      <div className={styles.toolbar}>
        {label}
        <button type="button" aria-label="Ad options" onClick={()=>setExplaining(v=>!v)}>•••</button>
        <button type="button" autoFocus aria-label="Close ad" onClick={dismiss}><X size={24}/></button>
      </div>
      {explaining&&<div className="absolute inset-x-4 top-20 z-50 mx-auto max-w-sm">{menu}</div>}
      <div className={styles.stage}>
        {video ? media : <>
          <img src={ad.assetUrl} referrerPolicy="no-referrer" alt="" className={styles.backdrop}/>
          {destination(<>{media}<span className="sr-only">{action}</span></>,styles.imageLink)}
        </>}
      </div>
      <div className={styles.copy}>
        <div>
          {ad.product&&<span className={styles.source}><Store size={18}/>P2P Market</span>}
          <h2>{title}</h2>
          <p className={ad.product?styles.price:styles.domain}>{detail}</p>
          {ad.why&&<details><summary>Why this ad?</summary><p>{ad.why}</p></details>}
          {destination(<>{action}{arrow}</>,styles.cta)}
        </div>
      </div>
    </div>
  </dialog>;
}
