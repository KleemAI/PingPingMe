// Synthetic, loopback-only drill. No payment provider, web traffic or live credentials.
import "reflect-metadata";
import {randomUUID} from "node:crypto";
import {readFileSync} from "node:fs";
import {DataSource} from "typeorm";
import {createRequire} from "node:module";
import assert from "node:assert/strict";
import {Client} from "pg";
const require=createRequire(import.meta.url);
const E=require("../dist/database/entities/advertising.entity");
const {P2PAdEntity}=require("../dist/database/entities/p2p.entity");
const {AdvertisingService}=require("../dist/advertising/advertising.service");
const {createBid}=require("../dist/advertising/auction");
const url=new URL(process.env.ADS_TEST_DATABASE_URL);
assert.equal(url.hostname,"127.0.0.1");
assert.equal(url.search,"");
const name="ads_test_"+randomUUID().replaceAll("-","");
const admin=new Client({connectionString:url.href});
await admin.connect();
const db=new DataSource({type:"postgres",host:url.hostname,port:Number(url.port),username:url.username,password:decodeURIComponent(url.password),database:name,entities:[...Object.values(E),P2PAdEntity],extra:{max:12}});
const count=Number(process.env.ADS_REQUESTS||200);
const concurrency=Number(process.env.ADS_WORKERS||10);
assert(Number.isInteger(count)&&count>=10&&count<=10000);
assert(Number.isInteger(concurrency)&&concurrency>=1&&concurrency<=64);
async function measure(label,n,workers,task){
  let index=0;const times=[],start=performance.now();
  await Promise.all(Array.from({length:workers},async()=>{
    while(index<n){
      const i=index++,t=performance.now();
      await task(i);
      times.push(performance.now()-t);
    }
  }));
  times.sort((a,b)=>a-b);
  console.log(label,{samples:n,workers,perSecond:Math.round(n*1000/(performance.now()-start)),p95ms:Math.ceil(times[Math.ceil(n*.95)-1])});
}
try{
  await admin.query("CREATE DATABASE "+name);
  await db.initialize();
  await db.query(readFileSync("sql/zenad.sql","utf8"));
  const ads=new AdvertisingService(db,{mode:"statement",prepaid:false});
  const seller={id:"synthetic",name:"Demo",role:"customer"};
  await ads.ensureAccount(seller);
  const campaigns=Array.from({length:100},(_,i)=>createBid(seller.id,{
    name:"Demo "+i,placement:i<10?"market":"all-chats",assetUrl:"https://img.example.com/test.png",
    clickThroughUrl:"https://shop.example.com",mimeType:"image/png",width:300,height:300,
    bidCpm:5,dailyBudget:10,countries:[],keywords:[],device:"all",maxPerDay:0,
    startsAt:new Date(Date.now()-60000).toISOString(),endsAt:new Date(Date.now()+86400000).toISOString()
  }));
  await db.manager.insert(E.AdCampaign,campaigns);
  await db.query("INSERT INTO ad_traffic(id,viewer,campaign,kind,reason) SELECT id,'sample',id,'alert','fixture' FROM ad_campaigns");
  const decision=async i=>{
    const result=await ads.decision({id:"shopper"+i,role:"customer"},{slot:"market",device:"mobile"},"192.0.2."+(i%200+1));
    assert(result.ad?.ticket,"Expected eligible ad");
  };
  await decision(-1);
  await measure("Decision",count,concurrency,decision);
  await measure("Dashboard",10,2,async()=>assert.equal((await ads.dashboard(seller)).campaigns.length,100));
  if(process.argv.includes("--recovery")){
    const {drill}=await import("./ads-recovery.mjs");
    await drill(admin,db,url,name);
  }
}finally{
  if(db.isInitialized)await db.destroy();
  await admin.query("DROP DATABASE IF EXISTS "+name);
  await admin.end();
}
