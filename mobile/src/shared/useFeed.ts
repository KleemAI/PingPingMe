import {useCallback,useEffect,useRef,useState} from "react";
import {covered,overlays,feedChanges,advertising,lists,marketInterest,type Feed,type ListName,type RequestApi} from "./advertising";

export function useFeed(api:RequestApi,user:string,similar?:string){
  const [data,setData]=useState<{user:string;feed:Feed}>();
  const [mode,select]=useState<ListName>(similar?"Similar":"For you");
  useEffect(()=>{if(similar)select("Similar");},[similar]);
  const feed:Feed=data?.user===user?data.feed:{trending:[]};
  const sequence=useRef(0);
  const reload=useCallback(()=>{
    const n=++sequence.current;
    void advertising(api,"feed",{}).then(feed=>{if(sequence.current===n)setData({user,feed});})
      .catch(()=>{if(sequence.current===n)setData(undefined);});
  },[api,user]);
  useEffect(()=>{feedChanges.add(reload);reload();return ()=>{feedChanges.delete(reload);sequence.current++;};},[reload]);
  const tabs=lists.filter(k=>k==="Shoppers also bought"?!!feed.peers?.length:k==="Buy next"?!!feed.next?.length:k==="All"||k==="Trending"||k==="Discover"||(k==="Similar"&&similar)||feed.scores);
  return {mode:tabs.includes(mode)?mode:"All" as ListName,tabs,select,feed,reload};
}

export function dwell(api:RequestApi,user:string,text:string,listing:string,open=true){
  let total=0,start=0,first=false,second=false;
  if(open)marketInterest(user,text,api,"view",listing);
  const tick=()=>{
    const duration=total+(start?Date.now()-start:0);
    if(duration>=10000&&!first){first=true;marketInterest(user,text,api,"dwell10");}
    if(duration>=30000&&!second){second=true;marketInterest(user,text,api,"dwell30");}
  };
  let timer:ReturnType<typeof setInterval>|undefined;
  const run=(on:boolean)=>{
    if(on&&!start){start=Date.now();timer=setInterval(tick,1000);}
    if(!on&&start){tick();total+=Date.now()-start;start=0;clearInterval(timer);}
  };
  const sync=()=>run(!covered());
  return (on:boolean)=>{
    if(on){overlays.add(sync);sync();}
    else{overlays.delete(sync);run(false);}
  };
}
