import type {DataSource} from "typeorm";
import type {AdCampaign,AdPreferences} from "../database/entities/advertising.entity";
import {campaignTopics,decay} from "./signals";
import {catalog} from "./topics";
import type {history} from "./conversions";

type Past=Awaited<ReturnType<typeof history>>;
type Row={kind:string;source:string;target:string;n:string;hits:string};
const hour=3600000;
const group=20,support=5;

// Aggregate inside PostgreSQL. No viewer IDs, search terms or individual baskets enter the cache.
async function train(db:DataSource,now:number){
  const rows:Row[]=await db.query(`
  WITH events AS (
    SELECT e.buyer,e.seller,e.listing,e.topic,e.kind,e.at FROM ad_conversions e
    JOIN ad_preferences p ON p."userId"=e.buyer AND p.automatic AND p.personalized
    WHERE e.at BETWEEN $1::timestamptz-interval '30 days' AND $1
      AND e.listing IS NOT NULL AND e.kind IN ('view','cart','checkout','purchase')
  ), sales AS (
    SELECT buyer,listing,min(at) at FROM events WHERE kind='purchase' GROUP BY buyer,listing
  ), baskets AS (
    SELECT *,row_number() OVER(PARTITION BY buyer ORDER BY at DESC,listing) pos FROM sales
  ), seeds AS (
    SELECT buyer,listing,max(at) at FROM events WHERE kind IN ('view','purchase') GROUP BY buyer,listing
  ), sources AS (
    SELECT listing,count(*) n FROM seeds GROUP BY listing HAVING count(*) >= $2
  ), sequences AS (
    SELECT *,lead(listing) OVER(PARTITION BY buyer ORDER BY at,listing) following FROM sales
  ), owners AS (
    SELECT seller,count(DISTINCT buyer) n FROM events WHERE kind='purchase' GROUP BY seller HAVING count(DISTINCT buyer)>=$2
  ), stages AS (
    SELECT buyer,listing,kind,min(at) at FROM events WHERE kind<>'purchase'
      AND at<=$1::timestamptz-interval '7 days' GROUP BY buyer,listing,kind
  ), exposure AS (
    SELECT i."viewerId" buyer,i."campaignId" campaign,bool_or(i.clicked) clicked
    FROM ad_impressions i JOIN ad_preferences p ON p."userId"=i."viewerId" AND p.automatic AND p.personalized
    WHERE i."listingId" IS NOT NULL AND i.seen BETWEEN $1::timestamptz-interval '30 days' AND $1
    GROUP BY i."viewerId",i."campaignId"
  ), converted AS (
    SELECT DISTINCT buyer,campaign FROM ad_conversions WHERE kind='purchase' AND campaign IS NOT NULL
      AND at BETWEEN $1::timestamptz-interval '30 days' AND $1
  )
  SELECT 'peer' kind,a.listing source,b.listing target,s.n,count(*) hits
    FROM seeds a JOIN sources s USING(listing) JOIN baskets b ON b.buyer=a.buyer AND b.pos<=20 AND b.listing<>a.listing
    GROUP BY a.listing,b.listing,s.n HAVING count(*)>=$3
  UNION ALL
  SELECT 'next',a.listing,a.following,s.n,count(*) FROM sequences a JOIN
    (SELECT listing,count(*) n FROM sales GROUP BY listing HAVING count(*)>=$2) s USING(listing)
    WHERE following IS NOT NULL GROUP BY a.listing,a.following,s.n HAVING count(*)>=$3
  UNION ALL
  SELECT 'seller',e.seller,e.topic,o.n,count(DISTINCT e.buyer) FROM events e JOIN owners o USING(seller)
    WHERE e.kind='purchase' AND e.topic IS NOT NULL GROUP BY e.seller,e.topic,o.n HAVING count(DISTINCT e.buyer)>=$3
  UNION ALL
  SELECT 'stage',a.kind,'',count(*),count(b.buyer) FROM stages a LEFT JOIN sales b
    ON a.buyer=b.buyer AND a.listing=b.listing AND b.at BETWEEN a.at AND a.at+interval '7 days'
    GROUP BY a.kind HAVING count(DISTINCT a.buyer)>=$2
  UNION ALL
  SELECT 'click',campaign,'',count(*),count(*) FILTER(WHERE clicked) FROM exposure
    GROUP BY campaign HAVING count(*)>=$2
  UNION ALL
  SELECT 'sale',campaign,'',count(*),count(c.buyer) FROM exposure LEFT JOIN converted c USING(buyer,campaign)
    GROUP BY campaign HAVING count(*)>=$2`,[new Date(now),group,support]);
  return new Model(rows,now);
}

export class Model{
  private links=new Map<string,Map<string,number>>();
  constructor(rows:Row[],readonly updated:number){
    for(const r of rows){
      const key=r.kind+":"+r.source;
      const links=this.links.get(key)??new Map<string,number>();
      links.set(r.target,(Number(r.hits)+1)/(Number(r.n)+2));
      this.links.set(key,links);
    }
  }
  get ready(){return this.links.size>0;}
  audience(seller:string){return this.links.has("seller:"+seller);}
  private rate(key:string){return this.links.get(key)?.get("");}
  predict(pref:AdPreferences|null,past:Past,now:number){
    if(!pref?.automatic||!pref.personalized)return;
    const scores=decay(pref.scores,now);
    const seen=new Set<string>(),owned=new Set<string>(),sellers=new Set<string>();
    const stages=new Map<string,string>();
    for(const e of past){
      if(e.kind==="purchase"){owned.add(e.listing);sellers.add(e.seller);}
      if(e.listing&&["view","purchase","cart","checkout","click"].includes(e.kind))seen.add(e.listing);
      if(e.listing&&!stages.has(e.listing)&&["checkout","cart","remove","view"].includes(e.kind))
        stages.set(e.listing,e.kind);
    }
    const collect=(type:string,ids:Set<string>)=>{
      const result=new Map<string,number>();
      for(const id of [...ids].slice(0,20)){
        for(const [target,value] of this.links.get(type+":"+id)??[]){
          if(!owned.has(target))result.set(target,Math.max(result.get(target)??0,value));
        }
      }
      return [...result].sort((a,b)=>b[1]-a[1]).slice(0,30).map(([k])=>k);
    };
    const peers=collect("peer",seen),next=collect("next",owned);
    const similar=(seller:string)=>{
      const profile=this.links.get("seller:"+seller);
      if(!profile||sellers.has(seller))return false;
      let dot=0,a=0,b=0;
      for(const k of Object.keys(catalog) as (keyof typeof catalog)[]){
        const x=scores[k]??0,y=profile.get(k)??0;
        dot+=x*y;a+=x*x;b+=y*y;
      }
      return a>=9&&b>0&&dot/Math.sqrt(a*b)>=.45;
    };
    const estimate=(id:string)=>{
      const stage=stages.get(id);
      if(!stage||owned.has(id))return 0;
      return this.rate("stage:"+stage)??0;
    };
    const score=(row:AdCampaign,base:number,views:number)=>{
      const id=row.campaign.product?.id;
      if(!id)return base;
      const click=this.rate("click:"+row.id),sale=this.rate("sale:"+row.id);
      const affinity=next.includes(id)?1:peers.includes(id) ? .75 : 0;
      const buying=estimate(id);
      if(!affinity&&!buying&&click===undefined&&sale===undefined)return base;
      const interest=Math.min(1,Math.max(0,...campaignTopics(row.campaign).map(k=>(scores[k]??0)/15)));
      const conversion=row.campaign.objective==="Sales";
      const outcome=conversion?(sale??base):(click??base);
      const predicted=.4*outcome+.25*(buying||sale||base)+.2*affinity+.15*interest;
      return .8*base+.2*predicted/(1+views*.25);
    };
    return {peers,next,similar,score,estimate};
  }
}

// One coalesced refresh per active API process, only when opted-in traffic arrives.
export class Learner{
  private cached?:Promise<Model>;
  private expires=0;
  invalidate(){this.cached=undefined;}
  get(db:DataSource,now:number){
    if(!this.cached||now>=this.expires){
      this.expires=now+hour;
      this.cached=train(db,now).catch((err)=>{
        console.warn("Marketplace learning unavailable",err.code);
        this.expires=now+60000;
        return new Model([],0);
      });
    }
    return this.cached;
  }
}
