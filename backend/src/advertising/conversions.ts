import {createHash} from "node:crypto";
import type {DataSource,EntityManager} from "typeorm";
import {AdCampaign,AdConversion,AdPreferences} from "../database/entities/advertising.entity";
import {marketTopics} from "./topics";
import {campaignTopics} from "./signals";

type Kind="view"|"cart"|"remove"|"checkout"|"purchase"|"lead";
type Event={buyer:string;seller:string;listing?:string;kind:Kind;source?:string;amount?:number;product?:string;ordered?:number};
const day=86400000;

// Keep aggregate reporting and billing intact while severing recommendation history.
export async function forget(tx:EntityManager,user:string){
  await tx.query('UPDATE ad_conversions SET buyer=NULL WHERE buyer=$1',[user]);
  await tx.query('UPDATE ad_impressions SET "listingId"=NULL WHERE "viewerId"=$1 AND "listingId" IS NOT NULL',[user]);
}

// Server-side marketplace events only. The client never supplies a price, seller or purchase.
export async function convert(db:DataSource,e:Event){
  if(e.buyer===e.seller)return;
  await db.transaction(async tx=>{
    const pref=await tx.findOne(AdPreferences,{where:{userId:e.buyer,automatic:true,personalized:true},lock:{mode:"pessimistic_write"}});
    if(!pref)return;
    const [{now}]=await tx.query("SELECT clock_timestamp() AS now") as {now:Date}[];
    const at=now.getTime();
    const cutoff=new Date(Math.min(e.ordered??at,at));
    // One product view per 30 minutes, one enquiry per seller per day.
    const source=e.source??Math.floor(at/(e.kind==="view"?1800000:e.kind==="lead"?day:1000));
    const id=createHash("sha256").update(JSON.stringify([e.kind,e.buyer,e.seller,e.listing,source])).digest("hex");
    const [touch]=e.kind==="remove"?[]:await tx.query(`
      SELECT i.id receipt,i."campaignId" campaign, i."listingId" listing,
        CASE WHEN i."clickedAt" BETWEEN $4::timestamptz-interval '7 days' AND $5 THEN 'click' ELSE 'view' END attribution
      FROM ad_impressions i JOIN ad_campaigns c ON c.id=i."campaignId"
      WHERE i."viewerId"=$1 AND c."ownerId"=$2 AND i."listingId" IS NOT NULL
        AND ($3::text IS NULL OR i."listingId"=$3) AND i.seen <= $5
        AND (i."clickedAt" BETWEEN $4::timestamptz-interval '7 days' AND $5
             OR i.seen >= $4::timestamptz-interval '1 day')
      ORDER BY CASE WHEN i."clickedAt" BETWEEN $4::timestamptz-interval '7 days' AND $5 THEN i."clickedAt" END DESC NULLS LAST,
        i.seen DESC,i.id LIMIT 1`,[e.buyer,e.seller,e.listing??null,now,cutoff]);
    await tx.createQueryBuilder().insert().into(AdConversion).values({
      id,buyer:e.buyer,seller:e.seller,listing:e.listing??touch?.listing??null,kind:e.kind,at:now,
      amount:e.kind==="purchase"?e.amount??0:0,topic:e.product?marketTopics(e.product)[0]??null:null,
      receipt:touch?.receipt??null,campaign:touch?.campaign??null,attribution:touch?.attribution??null,
    }).orIgnore().execute();
  });
}

type History={seller:string;listing:string;kind:string;at:Date;topic?:string};
export async function history(db:DataSource,user:string,now:Date):Promise<History[]>{
  return db.query(`SELECT seller,listing,kind,at,topic FROM ad_conversions
    WHERE buyer=$1 AND at>$2::timestamptz-interval '30 days'
    UNION ALL SELECT c."ownerId",i."listingId",'click',i."clickedAt",NULL
    FROM ad_impressions i JOIN ad_campaigns c ON c.id=i."campaignId"
    WHERE i."viewerId"=$1 AND i."listingId" IS NOT NULL AND i."clickedAt">$2::timestamptz-interval '14 days'
    ORDER BY at DESC`,[user,now]);
}

const related:Record<string,string[]>={
  electronics:["mobile accessories","software","gaming"],gaming:["electronics","software"],
  fashion:["jewellery","beauty"],sports:["fashion"],"home and furniture":["appliances"],
  education:["books"],books:["education"],travel:["mobile accessories"]
};
export function intent(row:AdCampaign,events:History[],now:number,lookalike=false){
  const c=row.campaign,product=c.product;
  if(!product)return {eligible:!c.retarget||c.retarget==="all",boost:0};
  const seller=events.filter(e=>e.seller===row.ownerId);
  const same=seller.filter(e=>e.listing===product.id);
  if(same.some(e=>e.kind==="purchase"))return {eligible:false,boost:0};
  const view=same.some(e=>e.kind==="view"&&now-e.at.getTime()<7*day);
  const cart=same.find(e=>["cart","remove","checkout"].includes(e.kind));
  const abandoned=cart?.kind==="cart"&&now-cart.at.getTime()>=3600000;
  const click=same.some(e=>e.kind==="click");
  const contact=seller.some(e=>e.kind==="lead");
  const buyer=seller.some(e=>e.kind==="purchase");
  const groups:Record<string,boolean>={all:true,lookalike,viewers:view,clickers:click,cart:abandoned,contacts:contact,buyers:buyer};
  const tags=campaignTopics(c);
  const complement=events.some(e=>e.kind==="purchase"&&e.topic&&tags.some(t=>related[e.topic!]?.includes(t)));
  return {eligible:!!groups[c.retarget??"all"],boost:abandoned ? .10 : click ? .07 : view ? .05 : complement ? .04 : 0};
}

export async function totals(db:DataSource,ids:string[]){
  if(!ids.length)return new Map<string,Metrics>();
  const rows=await db.query(`SELECT campaign,
    count(*) FILTER(WHERE kind='view') views,count(*) FILTER(WHERE kind='cart') carts,
    count(*) FILTER(WHERE kind='checkout') checkouts,count(*) FILTER(WHERE kind='lead') leads,
    count(*) FILTER(WHERE kind='purchase') purchases,
    count(*) FILTER(WHERE kind='purchase' AND attribution='click') direct,
    coalesce(sum(amount) FILTER(WHERE kind='purchase'),0) revenue
    FROM ad_conversions WHERE campaign=ANY($1::varchar[]) GROUP BY campaign`,[ids]);
  const out=new Map<string,Metrics>();
  for(const r of rows)out.set(r.campaign,{views:+r.views,carts:+r.carts,checkouts:+r.checkouts,leads:+r.leads,purchases:+r.purchases,direct:+r.direct,revenue:+r.revenue});
  return out;
}
type Metrics={views:number;carts:number;checkouts:number;leads:number;purchases:number;direct:number;revenue:number};
export const empty={views:0,carts:0,checkouts:0,leads:0,purchases:0,direct:0,revenue:0};
export function optimize(row:AdCampaign,base:number,m:Metrics=empty,shown:number,clicks:number,views:number,boost:number){
  const objective=row.campaign.objective??"Awareness";
  const results:Record<string,number>={Traffic:clicks,Engagement:clicks+m.views+m.carts,Messages:m.leads,Leads:m.leads,
    Sales:m.purchases*4+m.checkouts+m.carts*.5};
  const utility=objective==="Awareness"?1/(1+views):Math.min(1,((results[objective]??clicks)+1)*5/(shown+20));
  return Math.min(1,base*.8+utility*.2+boost);
}
