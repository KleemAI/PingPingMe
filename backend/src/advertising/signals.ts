import {catalog,marketTopics,type Topic} from "./topics";
import { createRequire } from "node:module";
import { isIP } from "node:net";
import type { DataSource } from "typeorm";
import { z } from "zod";
import { AdPreferences, type AdCampaign } from "../database/entities/advertising.entity";
import type { Profile } from "./audience";

const load=createRequire(__filename);
export const topic=z.enum(Object.keys(catalog) as [Topic,...Topic[]]);
export type Learning={
  recent?:{id:string;at:number}[]; purchases?:Partial<Record<Topic,{count:number;at:number}>>;
  hidden?:string[]; muted?:Partial<Record<Topic,number>>; cooldown?:Record<string,number>;
  last?:Record<string,number>;
};
export type Scores=Partial<Record<Topic,{value:number;at:number}>>;
export type Signals=Pick<Profile,"state"|"city"|"language"|"location">&{country?:string};
const day=86400000;
export const weights={view:2,category:2,search:3,purchase:10,cart:7,dwell10:4,dwell30:2,click:5,skip:-1,interested:5,similar:3,negative:-10};
export const activity=z.object({kind:z.enum(["view","category","search","dwell10","dwell30"]),topic,listing:z.string().regex(/^[\w-]{1,40}$/).optional()}).strict();

export function detect(ip?:string,locale?:string):Signals{
  const out:Signals={};
  const lang=locale?.split(/[-_,;]/)[0]?.trim().toLowerCase();
  if(lang&&/^[a-z]{2,3}$/.test(lang)){
    try{out.language=new Intl.DisplayNames(["en"],{type:"language"}).of(lang)?.toLowerCase();}catch{}
  }
  const addr=ip?.replace(/^::ffff:/,"");
  if(!addr||!isIP(addr)||/^(127\.|10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.|169\.254\.|::1$|fe80:|f[cd][a-f0-9]{2}:)/i.test(addr))return out;
  try{
    const geo=load("geoip-lite").lookup(addr);
    if(!geo?.country)return out;
    out.country=geo.country;
    if(geo.city){
      out.city=geo.city.toLowerCase();
      if(geo.ll)out.location={lat:Math.round(geo.ll[0]*100)/100,lng:Math.round(geo.ll[1]*100)/100};
    }
    if(geo.region)out.state=load("iso-3166-2").subdivision(geo.country+"-"+geo.region)?.name?.toLowerCase()??geo.region.toLowerCase();
  }catch{ /* An unavailable local database must not block ad delivery. */ }
  return out;
}
export function decay(scores:Scores,now:number){
  const result:Partial<Record<Topic,number>>={};
  for(const key of topic.options){
    const item=scores[key];
    if(!item||now-item.at>=30*day)continue;
    const value=item.value*2**(-Math.max(0,now-item.at)/(7*day));
    if(value>=0.5)result[key]=Number(value.toFixed(2));
  }
  return result;
}
export function effective(p:AdPreferences|null,now:number){
  if(!p?.personalized||!p.automatic)return p;
  const {country,...detected}=p.signals;
  const scores=decay(p.scores,now);
  const learned=topic.options.filter(t=>(scores[t]??0)>=1).sort((a,b)=>scores[b]!-scores[a]!);
  const manual=p.profile;
  // A corrected city or country must not inherit unrelated IP coordinates.
  if(p.country||manual.state||manual.city||manual.location){
    delete detected.location;
    if(p.country&&country!==p.country){delete detected.city;delete detected.state;}
    if(manual.state&&detected.state!==manual.state)delete detected.city;
    if(manual.city&&detected.city!==manual.city)delete detected.state;
  }
  return {...p,country:p.country||country||"",interests:[...new Set([...p.interests,...learned])],
    profile:{...detected,...manual,categories:[...new Set([...(manual.categories??[]),...learned])]}};
}
export function learn(row:AdPreferences,kind:keyof typeof weights,key:Topic,at:number,listing?:string){
  if(!row.personalized||!row.automatic)return;
  const history=row.learning??={},scores=row.scores;
  const last=history.last??={};
  if(kind==="view"&&listing)history.recent=[{id:listing,at},...(history.recent??[]).filter(x=>x.id!==listing&&at-x.at<30*day)].slice(0,20);
  const tag=kind+":"+key;
  if(["search","category","view","cart","dwell10","dwell30"].includes(kind)&&at-(last[tag]??0)<15000)return;
  last[tag]=at;
  const previous=decay(scores,at);
  for(const t of topic.options)if(!previous[t])delete scores[t];
  const value=Math.min(100,(previous[key]??0)+weights[kind]);
  if(value>0)scores[key]={value,at};else delete scores[key];

  if(kind==="purchase"){
    const purchases=history.purchases??={};
    const prev=purchases[key];
    purchases[key]={at,count:1+(prev&&at-prev.at<30*day?prev.count:0)};
  }
}
export async function record(db:DataSource,userId:string,kind:keyof typeof weights,key:Topic,listing?:string){
  await db.transaction(async tx=>{
    const row=await tx.findOne(AdPreferences,{where:{userId,personalized:true,automatic:true},lock:{mode:"pessimistic_write"}});
    if(!row)return;
    const [{instant}]=await tx.query("select clock_timestamp() as instant");
    learn(row,kind,key,instant.getTime(),listing);
    await tx.update(AdPreferences,{userId},{scores:row.scores,learning:row.learning});
  });
}
export function campaignTopics(c:AdCampaign["campaign"]){
  const candidates=[...c.audience?.categories??[],...c.targeting.keywords,c.product?.title??c.name];
  return [...new Set(candidates.flatMap(k=>Object.hasOwn(catalog,k)?[k as Topic]:marketTopics(k)))];
}
export function rank(row:AdCampaign,viewer:AdPreferences|null,topics:string[],now:number,
  views:number,shown:number,clicks:number,reports:number){
  const keys=campaignTopics(row.campaign);
  const learned=viewer?.automatic&&viewer.personalized?viewer.scores:{};
  const score=decay(learned,now);
  const interest=Math.max(0,...keys.map(k=>Math.max(topics.includes(k)?0.5:0,Math.min(1,(score[k]??0)/10))));
  const recent=Math.max(0,...keys.map(k=>learned[k]?2**(-Math.max(0,now-learned[k]!.at)/day):0));
  const quality=Math.max(0,Math.min(1,(clicks+1-reports*2)/(shown+20)*10));
  const bid=row.campaign.bidCpmMicros/(row.campaign.bidCpmMicros+5e6);
  const fresh=1/(1+views);
  return .35*interest+.25*recent+.15*quality+.15*bid+.10*fresh;
}
export function purchase(db:DataSource,buyer:string,product:string,kind:"purchase"|"cart"="purchase"){
  const key=marketTopics(product)[0];
  return key?record(db,buyer,kind,key):Promise.resolve();
}
