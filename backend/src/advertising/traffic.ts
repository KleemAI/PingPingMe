import {createHmac,randomUUID} from "node:crypto";
import {BadRequestException} from "@nestjs/common";
import type {EntityManager} from "typeorm";
import {AdCampaign,AdImpression,Advertiser} from "../database/entities/advertising.entity";
import {env} from "../config/env";

export async function logCase(tx:EntityManager,viewer:string,campaign:string|null,receipt:string|null,kind:string,reason:string){
  await tx.query(`INSERT INTO ad_traffic(id,viewer,campaign,receipt,kind,reason)
    VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
    [receipt?kind+":"+receipt:randomUUID(),viewer,campaign,receipt,kind,reason]);
}

const nextCleanup=new WeakMap<EntityManager,number>();
export async function checkNetwork(tx:EntityManager,viewer:string,ip:string){
  const network=createHmac("sha256",env.jwtSecret).update("ad-network:"+new Date().toISOString().slice(0,10)+":"+ip).digest("hex");
  // Include the inserted row explicitly: sibling CTEs share the pre-insert snapshot.
  const [r]=await tx.query(`WITH added AS (
    INSERT INTO ad_traffic(id,viewer,network,kind,reason,state)
    VALUES ($1,$2,$3,'request','','temporary') RETURNING viewer,network
  ), recent AS (
    SELECT viewer,network FROM ad_traffic
    WHERE kind='request' AND at>now()-interval '1 minute' AND (viewer=$2 OR network=$3)
    UNION ALL SELECT viewer,network FROM added
  )
  SELECT count(*) FILTER(WHERE viewer=$2) requests,
    count(distinct viewer) FILTER(WHERE network=$3) accounts FROM recent`,[randomUUID(),viewer,network]);
  if((nextCleanup.get(tx)??0)<=Date.now()){
    nextCleanup.set(tx,Date.now()+30000);
    await tx.query("DELETE FROM ad_traffic WHERE kind='request' AND at<now()-interval '5 minutes'");
  }
  if(r.requests>60||r.accounts>=12)await logCase(tx,viewer,null,String(Math.floor(Date.now()/60000))+":"+viewer,"alert",
    r.requests>60?"Rapid ad requests":"Shared network burst — verify before acting");
  return r.requests<=60;
}

export async function reviewTraffic(tx:EntityManager,user:string,id:string,action:string){
  const lock={mode:"pessimistic_write" as const};
  if(action==="complaint"){
    const row=await tx.findOne(AdCampaign,{where:{id,ownerId:user},lock});
    if(!row)throw new BadRequestException("Unknown campaign");
    if(!(await tx.query("SELECT 1 FROM ad_traffic WHERE campaign=$1 AND kind='complaint' AND state='pending'",[id])).length)
      await logCase(tx,user,id,null,"complaint","Advertiser requests a spending review");
  }else if(action==="invalidate"){
    const item=await tx.findOneBy(AdImpression,{id});
    if(!item)return {ok:false};
    const row=await tx.findOneOrFail(AdCampaign,{where:{id:item.campaignId},lock});
    const view=await tx.findOne(AdImpression,{where:{id},lock});
    if(!view)return {ok:false};
    if(view.prepaid==null)throw new BadRequestException("Historical funding unknown");
    await tx.query(`INSERT INTO ad_traffic(id,viewer,campaign,receipt,kind,reason,state,reviewer,resolved,amount,snapshot)
      VALUES($1,$2,$3,$4,'void',$5,'invalid',$6,now(),$7,$8)`,
      ["void:"+id,view.viewerId,row.id,id,view.prepaid?"Wallet correction":"Spend correction",user,view.costMicros,
        {seen:view.seen,clicked:view.clicked,clickedAt:view.clickedAt,creative:view.creativeId,prepaid:view.prepaid}]);
    if(view.prepaid&&view.costMicros){
      const result=await tx.increment(Advertiser,{userId:row.ownerId},"balanceMicros",view.costMicros);
      if(!result.affected)throw new BadRequestException("Missing advertiser");
    }
    await tx.query("UPDATE ad_conversions SET campaign=NULL,attribution=NULL WHERE receipt=$1",[id]);
    await tx.delete(AdImpression,{id});
  }else{
    await tx.query("UPDATE ad_traffic SET state='reviewed',reviewer=$1,resolved=now() WHERE id=$2 AND state='pending'",[user,id]);
  }
  return {ok:true};
}

export async function protection(tx:EntityManager,owner:string,admin:boolean){
  const totals=await tx.query(`SELECT t.campaign,count(*) FILTER(WHERE kind IN ('impression','click','void')) blocked,
    sum(amount) adjusted,count(*) FILTER(WHERE kind='complaint' AND state='pending') complaints
    FROM ad_traffic t JOIN ad_campaigns c ON t.campaign=c.id WHERE ($1 OR c."ownerId"=$2)
    GROUP BY t.campaign`,[admin,owner]);
  if(!admin)return {totals};
  const cases=await tx.query(`SELECT id,viewer,campaign,receipt,kind,reason,state,at,reviewer,resolved,amount
    FROM ad_traffic WHERE kind!='request' ORDER BY (state='pending') DESC,at DESC LIMIT 100`);
  const views=await tx.query(`SELECT id,"campaignId" campaign,"viewerId" viewer,seen,"costMicros" amount,clicked
    FROM ad_impressions WHERE prepaid IS NOT NULL ORDER BY seen DESC LIMIT 100`);
  const [counts]=await tx.query(`SELECT count(*) FILTER(WHERE kind IN ('impression','void')) invalid,
    count(*) FILTER(WHERE kind='click' OR snapshot->>'clicked'='true') rejected,
    count(*) FILTER(WHERE state='pending') pending FROM ad_traffic`);
  return {totals,traffic:{cases,views,...counts}};
}
