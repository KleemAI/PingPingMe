import {z} from "zod";
import type {EntityManager} from "typeorm";
import {AdCampaign,AdRates} from "../database/entities/advertising.entity";

const amount=z.number().positive().max(100000).multipleOf(.01);
export const settings=z.object({
  autoBid:z.boolean(),creative:z.boolean(),timing:z.boolean(),protect:z.boolean(),
  pool:amount.optional(),goal:z.enum(["objective","reach","clicks","leads","sales","cpa","roas"]),
  target:amount.optional()
}).strict().refine(v=>!["cpa","roas"].includes(v.goal)||!!v.target,"Enter a positive performance target");
export type Settings=z.infer<typeof settings>;
type Stats={shown:number;clicks:number;spent:number;orders:number;revenue:number;leads:number;today:number;total:number};
const blank=():Stats=>({shown:0,clicks:0,spent:0,orders:0,revenue:0,leads:0,today:0,total:0});
const day=86400000;
const clamp=(n:number,min:number,max:number)=>Math.min(max,Math.max(min,n));
export function evaluate(c:AdCampaign["campaign"],s:Stats,inr:number){
  const o=c.optimization;
  const goal=o?.goal&&o.goal!=="objective"?o.goal:
    c.objective==="Awareness"?"reach":!c.product?"clicks":c.objective==="Sales"?"sales":["Leads","Messages"].includes(c.objective??"")?"leads":"clicks";
  const usd=s.spent/1e6;
  const fx=c.currency==="INR"?c.fx??1:1;
  const roas=usd&&inr?s.revenue/(usd*inr):0;
  const cpa=s.orders?usd*fx/s.orders:0;
  const enough=s.shown>=100&&usd>0;
  let index=1;
  if(enough){
    if(goal==="roas")index=inr?roas/o!.target!:1;
    if(goal==="cpa")index=cpa?o!.target!/cpa:0;
    if(goal==="sales")index=(s.orders+1)/(usd+1);
    if(goal==="leads")index=(s.leads+1)/(usd+1);
    if(goal==="clicks")index=(s.clicks+1)/(s.shown*.02+1);
    if(goal==="reach")index=5000000/c.bidCpmMicros;
  }
  const missed=goal==="roas"||goal==="cpa"?index<.5:
    goal==="sales"?s.orders===0:goal==="leads"?s.leads===0:goal==="clicks"?s.clicks===0:false;
  const stopped=!!o?.protect&&s.shown>=500&&usd>0&&missed;
  const note=stopped?"Performance hold. Review results, then pause and edit to override.":
    goal==="roas"&&!inr?"Set an INR rate to optimize return.":!enough?"Learning from the last 30 days. Need 100 impressions and spend.":
    index<.75?"Below goal. Review the audience, bid and creative.":"Delivery is within the optimization range.";
  return {goal,weight:clamp(index,.25,2),stopped,note};
}

// Reallocate unused room from capped sets. Integer rounding always leaves any remainder unspent.
export function allocate(pool:number,sets:{id:string;cap:number;weight:number}[]){
  const limits=new Map<string,number>();
  let open=sets.slice(),left=pool;
  while(open.length){
    const total=open.reduce((s,x)=>s+x.weight,0);
    const capped=open.filter(x=>x.cap<=left*x.weight/total);
    if(!capped.length){
      for(const x of open)limits.set(x.id,Math.floor(left*x.weight/total));
      break;
    }
    for(const x of capped){limits.set(x.id,x.cap);left-=x.cap;}
    open=open.filter(x=>!limits.has(x.id));
  }
  return limits;
}

export function bidPrice(max:number,score:number,weight:number){
  return Math.max(1,Math.floor(max*clamp(.55+.35*clamp(score,0,1)+.1*weight,.6,1)));
}
type Bucket={shown:number;clicks:number};
export function creativeWeight(s?:Bucket){
  return !s||s.shown<30?5:clamp(Math.round(250*(s.clicks+1)/(s.shown+50)),1,15);
}
export function pace(hours:Bucket[],now:Date){
  if(hours.reduce((n,h)=>n+h.shown,0)<200)return;
  const weights=hours.map(h=>clamp((h.clicks+1)/(h.shown+50),.01,.06));
  const current=now.getUTCHours();
  const sum=(x:number[])=>x.reduce((a,b)=>a+b,0);
  const fraction=(sum(weights.slice(0,current))+weights[current]*now.getUTCMinutes()/60)/sum(weights);
  return Math.min(1,fraction+.05);
}
export type Plan={cap:number;available:number;weight:number;note:string;stopped:boolean;goal:string;
  fraction?:number;creative:Record<string,number>;today:number;pool?:number;poolSpent?:number;remaining:number};

export async function plans(em:EntityManager,rows:AdCampaign[],now:Date){
  const result=new Map<string,Plan>();
  const roots=[...new Set(rows.filter(r=>r.campaign.groupId||r.campaign.optimization).map(r=>r.campaign.groupId??r.id))];
  if(!roots.length)return result;
  const sets=await em.createQueryBuilder(AdCampaign,"a")
    .where("a.id IN (:...roots) OR a.campaign->>'groupId' IN (:...roots)",{roots}).getMany();
  if(!sets.some(r=>r.campaign.optimization))return result;
  const ids=sets.map(r=>r.id);
  const today=new Date(Math.floor(now.getTime()/day)*day);
  const since=new Date(now.getTime()-30*day);
  const events=await em.query(`SELECT "campaignId" id,"creativeId" creative,extract(hour from seen at time zone 'UTC') AS utc_hour,
     count(*) filter(where seen>=$2) shown,count(*) filter(where seen>=$2 AND clicked) clicks,
     sum("costMicros") filter(where seen>=$2) spent,sum("costMicros") filter(where seen>=$3) today,
     sum("costMicros") total FROM ad_impressions WHERE "campaignId"=ANY($1::varchar[]) GROUP BY 1,2,3`,[ids,since,today]);
  const orders=await em.query(`SELECT campaign id,count(*) filter(where kind='purchase') orders,
      sum(amount) filter(where kind='purchase') revenue,count(*) filter(where kind='lead') leads
      FROM ad_conversions WHERE campaign=ANY($1::varchar[]) AND at>=$2 GROUP BY campaign`,[ids,since]);
  const rate=await em.findOneBy(AdRates,{id:"global"});
  const stats=new Map(sets.map(r=>[r.id,{s:blank(),hours:Array.from({length:24},blank),ads:new Map<string,Bucket>()}]));
  for(const e of events){
    const {s,hours,ads}=stats.get(e.id)!;
    const creative=ads.get(e.creative)??{shown:0,clicks:0};
    for(const bucket of [s,hours[+e.utc_hour],creative]){bucket.shown+=+e.shown;bucket.clicks+=+e.clicks;}
    ads.set(e.creative,creative);
    s.spent+=Number(e.spent);s.today+=Number(e.today);s.total+=Number(e.total);
  }
  for(const r of orders)Object.assign(stats.get(r.id)!.s,{orders:+r.orders,revenue:+r.revenue,leads:+r.leads});
  for(const root of sets.filter(r=>!r.campaign.groupId)){
    const c=root.campaign;
    const pool=c.optimization?.pool?Math.floor(Math.round(c.optimization.pool*100)*1e6/Math.round((c.fx??1)*100)):undefined;
    const siblings=sets.filter(r=>r.ownerId===root.ownerId&&(r.id===root.id||r.campaign.groupId===root.id));
    const pooledSpend=siblings.reduce((n,r)=>n+stats.get(r.id)!.s.today,0);
    const active:{id:string;weight:number;cap:number}[]=[];
    for(const r of siblings){
      const a=r.campaign,o=a.optimization;
      if(!pool&&!o)continue;
      const {s,hours,ads}=stats.get(r.id)!;
      const evaluation=evaluate(a,s,a.currency==="INR"?a.fx??0:rate?.rates.inr??0);
      const creative:Record<string,number>={};
      if(o?.creative)for(const ad of a.creatives)creative[ad.id]=creativeWeight(ads.get(ad.id));
      const cap=a.dailyBudgetMicros!;
      const remaining=Math.max(0,(a.lifetimeBudgetMicros??Number.MAX_SAFE_INTEGER)-s.total);
      result.set(r.id,{...evaluation,cap,creative,remaining,today:s.today,available:cap-s.today,
        fraction:o?.timing?pace(hours,now):undefined,pool,poolSpent:pool?pooledSpend:undefined});
      if(r.status==="active"&&!evaluation.stopped&&Date.parse(a.startsAt!)<=+now&&Date.parse(a.endsAt!)>+now&&remaining>0)
        active.push({id:r.id,weight:evaluation.weight,cap:Math.min(cap,s.today+remaining)});
    }
    const shares=pool?allocate(pool,active):null;
    for(const r of siblings){
      const p=result.get(r.id);
      if(!p)continue;
      if(shares)p.cap=shares.get(r.id)??0;
      p.available=Math.max(0,Math.min(p.cap-p.today,p.remaining,(pool??Infinity)-pooledSpend));
      if(!p.stopped&&p.available<1)p.note="Spending limit reached. Check daily, shared and lifetime limits.";
    }
  }
  return result;
}

export function delivery(row:AdCampaign,plan:Plan|undefined,rank:number){
  if(!plan)return {row,rank};
  const c=row.campaign,maximum=c.bidCpmMicros/1000;
  const price=c.optimization?.autoBid?bidPrice(maximum,rank,plan.weight):maximum;
  if(plan.stopped||price>plan.available||plan.fraction!==undefined&&plan.today>plan.cap*plan.fraction)return;
  const creatives=c.creatives.map(ad=>({...ad,weight:plan.creative[ad.id]??ad.weight}));
  const adjusted=c.optimization?.autoBid||c.optimization?.goal&&c.optimization.goal!=="objective";
  return {row:{...row,campaign:{...c,bidCpmMicros:price*1000,dailyBudgetMicros:plan.cap,creatives}},
    rank:adjusted?Math.min(1,rank*.85+plan.weight*.075):rank,customPace:plan.fraction!==undefined};
}
