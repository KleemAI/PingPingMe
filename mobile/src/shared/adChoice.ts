import {createContext,useEffect,useState} from "react";
import {advertising,resetInterests,type RequestApi} from "./advertising";

export const AdReady=createContext(true);
export const options=[
  {id:"general",label:"Continue with general ads"},
  {id:"personalized",label:"Allow personalized offers"}
] as const;
export const generalCopy="General ads can match what you’re looking at in Market right now. We don’t save that activity for advertising.";
export const personalCopy="Personalized offers also use approximate IP location, language and interests learned from marketplace searches, views, carts, checkouts, shop enquiries and purchases to recommend products and measure ad results. Scores expire after 30 inactive days.";
export const privacyCopy="We compare shopping patterns across opted-in customers for recommendations and similar audiences. Private messages and contacts are excluded. Change your choice anytime in P2P → Profile → Ad privacy & interests.";

export function useAdChoice(user:string|undefined,api:RequestApi){
  const [result,setResult]=useState({user:"",phase:"checking" as "checking"|"asking"|"saving"|"error"|"ready"});
  const phase=result.user===user?result.phase:"checking";
  useEffect(()=>{
    resetInterests();
    if(!user)return;
    let active=true;
    const finish=(needed:boolean)=>{
      if(!active)return;
      active=false;
      setResult({user,phase:needed?"asking":"ready"});
    };
    // An offline ad service must never lock someone out of their account.
    const timer=setTimeout(()=>finish(false),10000);
    advertising(api,"choice",{}).then(r=>finish(r.needed===true)).catch(()=>finish(false));
    return ()=>{active=false;clearTimeout(timer);setResult({user:"",phase:"checking"});};
  },[user,api]);
  async function choose(choice:"general"|"personalized"){
    if(!user||phase==="saving")return;
    setResult({user,phase:"saving"});
    try{
      const saved=await advertising(api,"choice",{choice});
      if(saved.needed!==false)throw new Error();
      setResult(old=>old.user===user?{user,phase:"ready"}:old);
    }catch{setResult(old=>old.user===user?{user,phase:"error"}:old);}
  }
  return {ready:!!user&&phase==="ready",visible:!!user&&phase!=="checking"&&phase!=="ready",
    busy:phase==="saving",failed:phase==="error",choose,
    later:()=>setResult({user:user??"",phase:"ready"})};
}
