import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import { DataSource } from "typeorm";
import Stripe from "stripe";

const require=createRequire(import.meta.url);
const out=resolve(process.env.ADS_DIST ?? "dist");
const { createBid, auction, price, verifyTicket }=require(out+"/advertising/auction.js");
const { AdvertisingService }=require(out+"/advertising/advertising.service.js");
const { BillingService }=require(out+"/advertising/billing.service.js");
const entities=require(out+"/database/entities/advertising.entity.js");
const { P2PAdEntity }=require(out+"/database/entities/p2p.entity.js");
async function approvedBid(service,user,body){
  const result=await service.bid(user,body);
  assert.equal(result.status,"draft");
  await service.change(admin,{id:result.id,action:"approve"});
  return result;
}
const admin={id:"team",name:"Nisha",role:"admin"}, owner={id:"owner",name:"Arjun",role:"customer"}, viewer={id:"reader",name:"Reader",role:"customer"};
const sample={
  name:"Streaming subscription",placement:"market",assetUrl:"https://img.example.com/ad.png",
  clickThroughUrl:"https://store.example.com/offer",mimeType:"image/png",width:900,height:600,
  bidCpm:5,dailyBudget:10,countries:[],keywords:[],device:"all",maxPerDay:0,
  startsAt:new Date(Date.now()-60000).toISOString(),endsAt:new Date(Date.now()+86400000).toISOString(),
};
const person={id:viewer.id,device:"mobile",country:"IN"};
const eligible=(overrides={},priority=50)=>{
  const row=createBid(owner.id,{...sample,...overrides});
  row.campaign.priority=priority; row.status="active";
  return {row,balance:1e8,spent:0,views:0};
};

const {detect,decay,purchase}=require(out+"/advertising/signals.js");
test("No location from localhost, local IP lookup, score decay and expiry",()=>{
  assert.deepEqual(detect("127.0.0.1","hi-IN"),{language:"hindi"});
  assert.equal(detect("8.8.8.8").country,"US");
  const scores={music:{value:10,at:0}};
  assert.equal(decay(scores,7*86400000).music,5);
  assert.deepEqual(decay(scores,30*86400000),{});
});
const {matches,filters,potential}=require(out+"/advertising/audience.js");
test("Audience filters require opt-in and apply exclusions before inclusion",()=>{
  const viewer={country:"IN",personalized:true,interests:["music"],profile:{
    state:"maharashtra",city:"mumbai",age:30,gender:"woman",language:"hindi",categories:["electronics"],location:{lat:19.08,lng:72.88}}};
  const f=filters.parse({countries:["in"],device:"mobile",keywords:["Music"],audience:{
    minAge:30,maxAge:30,states:["Maharashtra"],cities:["Mumbai"],languages:["Hindi"],gender:"woman",categories:["electronics"],
    area:{lat:19.08,lng:72.88,km:5},os:"android"}});
  const fits=(extra={},v=viewer)=>matches({...f.audience,...extra},v,v.interests,"android");
  assert.ok(fits());
  assert.ok(potential(f,viewer));
  assert.ok(!potential({...f,countries:["US"]},viewer));
  assert.ok(!fits({}, {...viewer,personalized:false}));
  for(const bad of [{excludeCities:["mumbai"]},{excludeCountries:["IN"]},{excludeInterests:["music"]},
    {cities:["pune"]},{states:["goa"]},{languages:["english"]},{minAge:31},{maxAge:29},{categories:["fashion"]},
    {gender:"man"},{os:"ios"},{area:{lat:19.18,lng:72.88,km:5}}])assert.ok(!fits(bad));
  assert.ok(matches({},null,[]));
  for(const bad of [{minAge:17},{minAge:40,maxAge:30},{area:{lat:95,lng:0,km:5}}])
    assert.throws(()=>filters.parse({...f,audience:bad}));
});

test("All pricing modes respect the reach ceiling and preserve cheaper bids",()=>{
  for(const [bidCpm,cost] of [[5,2787],[2.01,1206],[0.01,6],[15,2787]]){
    const {row}=eligible({pricing:"metaReach",bidCpm,dailyBudget:0.01});
    assert.equal(price(row.campaign),cost);
    assert.equal(row.campaign.dailyBudgetMicros,10000);
  }
  assert.equal(price(eligible().row.campaign),2787);
  assert.equal(price(eligible({pricing:"manual"}).row.campaign),2787);
  assert.equal(price(eligible({pricing:"manual",bidCpm:1}).row.campaign),1000);
  assert.equal(price(eligible({pricing:"benchmark",bidCpm:10}).row.campaign),2787);
  assert.throws(()=>eligible({currency:"INR",fx:85,bidCpm:0.01}));
});

test("ZenAd validates HTTPS, policy, MIME, dates, budget and advertiser-controlled fields",()=>{
  for(const extra of [{assetUrl:"javascript:alert(1)"},{clickThroughUrl:"http://example.org"},
    {bidCpm:-1},{maxPerDay:-1},{dailyBudget:0},{mimeType:"video/mp4"},{mimeType:"text/html"},
    {startsAt:sample.endsAt},{priority:950},{status:"active"}])
    assert.throws(()=>createBid(owner.id,{...sample,...extra}));
  process.env.ZENAD_BLOCKED_DOMAINS="example.com";
  try{assert.throws(()=>createBid(owner.id,sample),/Blocked domain/);}finally{delete process.env.ZENAD_BLOCKED_DOMAINS;}
});

test("Creative screening distinguishes ordinary ads from suspicious ads before submission",()=>{
  for (const name of ["Spring earrings","Amethyst bracelet","Something new"]) {
    const row=createBid(owner.id,{...sample,name});
    assert.equal(row.status,"active");
    assert.equal(row.campaign.status,"active");
    assert.deepEqual(row.campaign.reviewReasons,[]);
  }
  for(const fields of [{name:"Guaranteed PROFIT!"},{name:"Get-rich-quick course"},{keywords:["casino"]},
    {clickThroughUrl:"https://bit.ly/sale"},{assetUrl:"https://img.example.org/share%20your%20otp.jpg"}]){
    const row=createBid(owner.id,{...sample,...fields});
    assert.equal(row.status,"draft");
    assert.equal(row.campaign.status,"draft");
    assert.ok(row.campaign.reviewReasons.length);
  }
  assert.throws(()=>createBid(owner.id,{...sample,reviewReasons:[]}));
  process.env.ZENAD_REVIEW_TERMS="restricted offer";
  process.env.ZENAD_REVIEW_DOMAINS="example.org";
  try{
    assert.equal(createBid(owner.id,{...sample,name:"Restricted offer"}).status,"draft");
    assert.equal(createBid(owner.id,{...sample,clickThroughUrl:"https://shop.example.org/item"}).status,"draft");
  }finally{delete process.env.ZENAD_REVIEW_TERMS;delete process.env.ZENAD_REVIEW_DOMAINS;}
});

test("One campaign targets selected placements, including legacy single-placement entries",async()=>{
  const {placement,...fields}=sample;
  for(const placements of [undefined,[],["market","market"],["market","personal"],"market"])
    assert.throws(()=>createBid(owner.id,{...fields,placements}));
  assert.throws(()=>createBid(owner.id,{...sample,placements:["all-chats"]}));
  const placements=["market","all-chats","announcements"];
  const row=createBid(owner.id,{...fields,placements});
  assert.equal(row.placement,placement);
  const pick=slot=>auction(slot,person,[],[{row,balance:1e8,spent:0,views:0}],new Date());
  for(const slot of placements) assert.equal(verifyTicket(person.id,(await pick(slot)).ticket,false).campaignId,row.id);
  delete row.campaign.placements;
  assert.ok(await pick("market"));
  assert.equal(await pick("all-chats"),null);
});

test("Priority, CPM, mixed media, slot, country, cap, pacing, date and budget",async()=>{
  const now=new Date(), pick=(...rows)=>auction("market",person,["music"],rows,now);
  const a=eligible({bidCpm:2}), b=eligible({mimeType:"video/mp4",durationSeconds:30,bidCpm:6});
  assert.equal(price(a.row.campaign),2000);
  assert.equal((await pick(a,b)).format,"video");
  a.row.campaign.priority=51;
  const ad=await pick(a,b);
  assert.equal(ad.format,"display");
  assert.equal(verifyTicket(person.id,ad.ticket,false).campaignId,a.row.id);
  assert.throws(()=>verifyTicket("different",ad.ticket,false));
  assert.throws(()=>verifyTicket(person.id,ad.ticket+"x",false));
  const future=eligible(); future.row.campaign.startsAt=sample.endsAt;
  const expired=eligible(); expired.row.campaign.endsAt=sample.startsAt;
  const draft=eligible(); draft.row.status="draft";
  assert.equal(await pick({...a,balance:0},{...a,spent:1e7},{...eligible({maxPerDay:1}),views:1},
    draft,future,expired,eligible({countries:["US"]}),eligible({keywords:["art"]}),
    eligible({device:"desktop"}),eligible({placement:"all-chats"})),null);
  now.setUTCHours(0,1);
  assert.equal(await pick({...a,spent:2e6}),null);
});

test("Same-priority campaigns rotate by confirmed viewer history after eligibility checks",async()=>{
  const now=new Date();
  const winner=async(...rows)=>(await auction("market",person,[],rows,now))?.name;
  const high=eligible({name:"Higher bid",bidCpm:2});
  const low=eligible({name:"Lower bid",bidCpm:1.5});
  assert.equal(await winner(low,high),"Higher bid");
  const frequent={...high,views:12,lastSeenMs:now.getTime()-10000};
  assert.equal(await winner(frequent,low),"Lower bid");
  const recent={...low,views:1,lastSeenMs:now.getTime()-2000};
  assert.equal(await winner(frequent,recent),"Higher bid","a new campaign shouldn't repeat until it catches up");
  const third={...eligible({name:"Third",bidCpm:1}),views:2,lastSeenMs:now.getTime()-5000};
  assert.equal(await winner(frequent,recent,third),"Third","fewest views among the remaining candidates");
  assert.equal(await winner(frequent,eligible({countries:["US"]}),{...eligible({maxPerDay:1}),views:1}),"Higher bid");
  assert.equal(await winner({...eligible({name:"Priority"},51),views:10,lastSeenMs:now.getTime()},low),"Priority");
});

test("Isolated PostgreSQL lifecycle, signed Stripe credits, concurrent billing and reporting",
  {skip:!process.env.ADS_TEST_DATABASE_URL},async t=>{
    const url=new URL(process.env.ADS_TEST_DATABASE_URL);
    assert.equal(url.hostname,"127.0.0.1","Only run against an isolated local PostgreSQL");
    const schema="ads_"+randomUUID().replaceAll("-","");
    const db=new DataSource({type:"postgres",url:url.href,schema,entities:[...Object.values(entities),P2PAdEntity],
      extra:{options:"-c search_path="+schema}});
    await db.initialize();
    try{
      await db.query('CREATE SCHEMA "' +schema+'"');
      await db.transaction(async tx=>{
        await tx.query('SET LOCAL search_path TO "' +schema+'"');
        await tx.query(readFileSync("sql/zenad.sql","utf8").replace("BEGIN;","").replace("COMMIT;",""));
      });
      const billing=new BillingService(db), ads=new AdvertisingService(db,billing);
      ads.inspectMedia=async()=>({frames:1,reasons:[]}); // Fixture URLs are offline.
      process.env.ZENAD_BILLING="stripe";
      process.env.ZENAD_STRIPE_SECRET_KEY="sk_test_local_only";
      process.env.ZENAD_STRIPE_WEBHOOK_SECRET="whsec_local_test";
      process.env.ZENAD_WEB_ORIGIN="http://localhost:3000";
      const decide=(slot="market")=>ads.decision(viewer,{slot,device:"mobile",topics:["entertainment"]});
      assert.equal((await ads.dashboard(owner)).account,null);
      await Promise.all([ads.ensureAccount(owner),ads.ensureAccount(owner)]);
      const account=(await ads.dashboard(owner)).account;
      assert.equal(account.company,"Arjun");
      assert.equal(account.status,"approved");
      await db.getRepository(entities.Advertiser).update({userId:owner.id},{company:"Store",status:"pending"});
      await ads.ensureAccount(owner);
      assert.equal((await ads.dashboard(owner)).account.company,"Store");
      assert.equal((await ads.dashboard(owner)).account.status,"approved");
      const direct=await ads.bid(admin,sample);
      assert.equal(direct.status,"draft");
      await ads.change(admin,{id:direct.id,action:"approve"});
      assert.equal((await ads.dashboard(admin)).account.company,"Nisha");
      await ads.change(admin,{id:direct.id,action:"end"});
      const {id,status}=await ads.bid(owner,{...sample,name:"Double your money",keywords:["entertainment"],countries:["IN"],maxPerDay:2});
      assert.equal(status,"draft");
      assert.equal((await ads.dashboard(owner)).campaigns[0].reviewReasons,undefined);
      const queue=(await ads.dashboard(admin)).campaigns.filter(c=>c.status==="draft");
      assert.equal(queue.length,1);
      assert.match(queue[0].reviewReasons.join(" "),/double your money/);
      await assert.rejects(()=>ads.change(owner,{id,action:"resume"}));
      await assert.rejects(()=>ads.change(owner,{id,action:"approve"}));
      await assert.rejects(()=>ads.change(viewer,{id,action:"end"}));
      await assert.rejects(()=>ads.decision(viewer,{slot:"personal",device:"mobile"}));
      await ads.change(admin,{id,action:"approve",priority:61});
      assert.equal((await decide()).ad,null);
      const payload=JSON.stringify({type:"checkout.session.completed",data:{object:{
        id:"cs_test_"+schema,amount_total:500,currency:"usd",mode:"payment",payment_status:"paid",
        metadata:{purpose:"zenad-credit",account:owner.id},
      }}});
      const signature=Stripe.webhooks.generateTestHeaderString({payload,secret:process.env.ZENAD_STRIPE_WEBHOOK_SECRET});
      await assert.rejects(()=>billing.webhook(Buffer.from(payload),"bad"));
      await Promise.all([1,2].map(()=>billing.webhook(Buffer.from(payload),signature)));
      await ads.ensureAccount(owner);
      assert.equal((await ads.dashboard(owner)).account.balanceMicros,5e6);
      await ads.preferences(viewer,{country:"IN",personalized:false,interests:["entertainment"]});
      assert.equal((await decide()).ad,null);
      await ads.preferences(viewer,{country:"IN",personalized:true,interests:[]});
      const {ad}=await decide();
      assert.ok(ad.ticket);
      assert.equal((await ads.dashboard(owner)).campaigns[0].impressions,0);
      await t.test("Phase 6 visibility, duplicate clicks, complaint permissions, atomic refund and replay",async()=>{
        const show=ticket=>ads.event(viewer,{ticket,kind:"impression",visibleMs:1000,visiblePercent:50},true);
        const early=(await decide()).ad;
        assert.equal((await show(early.ticket)).ok,false);
        const valid=(await decide()).ad;
        await new Promise(resolve=>setTimeout(resolve,1100));
        assert.equal((await show(valid.ticket)).ok,true);
        assert.equal((await show(early.ticket)).ok,false);
        assert.equal((await ads.dashboard(owner)).account.balanceMicros,5e6-2787);
        await Promise.all([1,2].map(()=>ads.event(viewer,{kind:"click",ticket:valid.ticket},true)));
        await assert.rejects(()=>ads.traffic(viewer,{action:"complaint",id}));
        await ads.traffic(owner,{action:"complaint",id});
        assert.equal((await ads.dashboard(owner)).traffic,undefined);
        assert.equal((await ads.dashboard(owner)).operations,undefined);
        assert.ok((await ads.dashboard(admin)).operations.started);
        const traffic=(await ads.dashboard(admin)).traffic;
        assert.equal(Number(traffic.rejected),1);
        assert.equal(Number(traffic.invalid),1);
        const correction={action:"invalidate",id:traffic.views[0].id};
        await assert.rejects(()=>ads.traffic(owner,correction));
        await Promise.all([1,2].map(()=>ads.traffic(admin,correction)));
        assert.equal((await show(valid.ticket)).ok,false);
        const after=await ads.dashboard(owner);
        assert.equal(after.account.balanceMicros,5e6);
        assert.equal(after.campaigns[0].impressions,0);
        assert.equal(Number(after.campaigns[0].safety.adjusted),2787);
      });
      await t.test("Phase 6 network signal, distinct reports, review and restart without charges",async()=>{
        for(let i=0;i<12;i++){
          const person={...viewer,id:"reporter"+i};
          await ads.preferences(person,{country:"IN",personalized:true,interests:[]});
          const result=await ads.decision(person,{slot:"market",device:"mobile",topics:["entertainment"]},"192.0.2.1");
          if(i>=9){
            assert.ok(result.ad?.ticket);
            for(let j=0;j<2;j++)await ads.feedback(person,{ticket:result.ad.ticket,action:"report"});
            assert.equal((await db.getRepository(entities.AdCampaign).findOneBy({id})).status,i===11?"draft":"active");
          }
        }
        const report=await ads.dashboard(admin);
        assert.ok(report.traffic.cases.some(c=>c.kind==="alert"));
        assert.equal(report.traffic.cases.filter(c=>c.kind==="report").length,3);
        assert.equal((await decide()).ad,null);
        await ads.change(admin,{id,action:"approve",priority:61});
        assert.equal((await ads.dashboard(owner)).account.balanceMicros,5e6);
      });
      await t.test("6B immediate private report, admin review and replay protection",async()=>{
        const person={...viewer,id:"privacy-case"};
        await ads.preferences(person,{country:"IN",personalized:true,interests:[]});
        const {ad}=await ads.decision(person,{slot:"market",device:"mobile",topics:["entertainment"]});
        const complaint={ticket:ad.ticket,action:"report",privateMedia:true};
        await ads.feedback(person,complaint);
        assert.equal((await decide()).ad,null);
        const item=(await ads.dashboard(admin)).campaigns.find(c=>c.id===id);
        assert.equal(item.status,"draft");
        assert.match(item.reviewReasons.join(" "),/verify consent/);
        await ads.change(admin,{id,action:"approve",priority:61});
        await ads.feedback(person,complaint);
        assert.equal((await ads.dashboard(owner)).campaigns.find(c=>c.id===id).status,"active");
      });
      const event=(ticket,kind="impression")=>ads.event(viewer,{ticket,kind});
      await Promise.all([1,2,3].map(()=>event(ad.ticket)));
      await Promise.all([1,2].map(()=>event(ad.ticket,"click")));
      const [a,b]=await Promise.all([decide(),decide()]);
      await Promise.all([event(a.ad.ticket),event(b.ad.ticket)]);
      assert.equal((await decide()).ad,null);
      const dashboard=await ads.dashboard(owner);
      assert.equal(dashboard.account.balanceMicros,5e6-2787);
      const row=dashboard.campaigns[0];
      assert.deepEqual([row.impressions,row.clicks,row.reach,row.charges,row.spent,row.ctr,row.today],[2,1,1,1,0.002787,50,0.002787]);
      assert.equal((await ads.dashboard(viewer)).campaigns.length,0);
      await ads.change(owner,{id,action:"pause"});
      await ads.change(owner,{id,action:"resume"});
      await ads.change(owner,{id,action:"end"});
      await assert.rejects(()=>ads.change(owner,{id,action:"resume"}));

      // Same viewer, new campaign. Ten chats issue ten tickets before any are confirmed.
      const {placement:originalSlot,...allSlots}=sample;
      const campaign=await approvedBid(ads,owner,{...allSlots,placements:["all-chats",originalSlot,"announcements"],
        startsAt:new Date(Date.now()-48*3600000).toISOString(),maxPerDay:10});
      const snapshot=async()=>{
        const d=await ads.dashboard(owner);
        const c=d.campaigns.find(x=>x.id===campaign.id);
        return [c.impressions,c.reach,c.charges,c.clicks,c.spent,c.today,d.account.balanceMicros];
      };
      const before=dashboard.account.balanceMicros;
      const tickets=await Promise.all(Array.from({length:10},async(_,i)=>{
        const {ad}=await ads.decision(viewer,{slot:"all-chats",device:i%2?"mobile":"desktop"});
        return ad.ticket;
      }));
      assert.equal(new Set(tickets).size,10);
      await assert.rejects(()=>ads.event(admin,{ticket:tickets[0],kind:"impression"}));
      const receipts=await Promise.all(tickets.map(ticket=>event(ticket)));
      assert.ok(receipts.every(r=>r.ok));
      await event(tickets[0]);
      await Promise.all([event(tickets[0],"click"),event(tickets[0],"click"),event(tickets[1],"click")]);
      assert.deepEqual(await snapshot(),[10,1,1,2,0.002787,0.002787,before-2787]);
      assert.equal((await decide()).ad,null,"free repeat views still count toward the frequency cap");
      // Move all prior displays outside both the daily budget and the rolling cap.
      await db.getRepository(entities.AdImpression).update({campaignId:campaign.id},{seen:new Date(Date.now()-25*3600000)});
      await ads.change(owner,{id:campaign.id,action:"pause"});
      await ads.change(owner,{id:campaign.id,action:"resume"});
      await event((await decide("announcements")).ad.ticket);
      await event((await decide("market")).ad.ticket);
      assert.deepEqual(await snapshot(),[12,1,1,2,0.002787,0,before-2787]);
      const second=await ads.decision(admin,{slot:"market",device:"desktop"});
      await ads.event(admin,{ticket:second.ad.ticket,kind:"impression"});
      assert.deepEqual(await snapshot(),[13,2,2,2,0.005574,0.002787,before-5574]);
      process.env.ZENAD_BILLING="statement";
      const third={...viewer,id:"reader3"};
      for(const slot of ["all-chats","market"]){
        const {ad}=await ads.decision(third,{slot,device:"mobile"});
        await ads.event(third,{ticket:ad.ticket,kind:"impression"});
      }
      assert.deepEqual(await snapshot(),[15,3,3,2,0.008361,0.005574,before-5574]);
      process.env.ZENAD_BILLING="stripe";
      await ads.change(owner,{id:campaign.id,action:"end"});

      // Keep all listing fixtures in the disposable schema, including the visibility subqueries.
      await db.query(`
        CREATE TABLE users (id text, role text, active boolean, p2p_suspended boolean, verified boolean, reseller_id text);
        CREATE TABLE resellers (id text, status text);
        CREATE TABLE p2p_cancellation_limits (user_id text, blocked_until timestamptz);
        CREATE TABLE p2p_profiles (user_id text, upi text, bank text);
        CREATE TABLE p2p_ads (id text, merchant_id text, product text, price numeric, plans jsonb, available_qty int,
          min_amount numeric, max_amount numeric, payments text[], image jsonb, side text, online boolean);
        INSERT INTO users VALUES ('owner','customer',true,false,true,null);
        INSERT INTO p2p_profiles VALUES ('owner','test',null);
        INSERT INTO p2p_ads VALUES ('pa_1','owner','Earrings',199,'[]',3,199,597,ARRAY['UPI'],
          '{"id":"f_1","mime":"image/jpeg"}','sell',true);
      `);
      const {name,assetUrl,clickThroughUrl,mimeType,placement,...common}=sample;
      const bid={...common,productId:"pa_1",photoId:"f_1",placements:[placement,"announcements"],maxPerDay:2};
      for (const extra of [{productId:"unknown"},{photoId:"private"},{clickThroughUrl},{assetUrl},{name},{mimeType}])
        await assert.rejects(()=>ads.bid(owner,{...bid,...extra}));
      await assert.rejects(()=>ads.bid(admin,bid),/unavailable/);
      await db.query("UPDATE p2p_ads SET product='Guaranteed profit'");
      const held=await ads.bid(owner,bid);
      assert.equal(held.status,"draft");
      assert.equal((await decide()).ad,null);
      assert.equal((await decide("announcements")).ad,null);
      await db.query("UPDATE p2p_ads SET online=false");
      await assert.rejects(()=>ads.change(admin,{id:held.id,action:"approve"}),/unavailable/);
      await ads.change(admin,{id:held.id,action:"reject"});
      await db.query("UPDATE p2p_ads SET online=true, product='Earrings'");
      const promotion=await ads.bid(owner,bid);
      assert.equal(promotion.status,"draft");
      assert.equal((await decide()).ad,null);
      await assert.rejects(()=>ads.change(owner,{id:promotion.id,action:"resume"}));
      await assert.rejects(()=>ads.change(owner,{id:promotion.id,action:"approve"}));
      await ads.change(admin,{id:promotion.id,action:"approve"});
      await assert.rejects(()=>ads.change(admin,{id:promotion.id,action:"approve"}));
      const promoted=(await decide()).ad;
      assert.equal((await decide("all-chats")).ad,null);
      const card=(await decide("announcements")).ad;
      assert.equal(verifyTicket(viewer.id,card.ticket,false).campaignId,promotion.id);
      assert.equal(promoted.url,"bizmsg://p2p/trade/pa_1");
      assert.equal(promoted.assetUrl,"/api/files/f_1");
      assert.deepEqual(promoted.product,{id:"pa_1",photoId:"f_1",price:199,title:"Earrings",from:false});
      await event(promoted.ticket);
      const receipt=(await decide()).ad.ticket;
      await db.query("UPDATE p2p_ads SET available_qty=0");
      assert.equal((await decide()).ad,null);
      assert.equal((await event(receipt)).ok,false);
      await db.query("UPDATE p2p_ads SET available_qty=2, image='{\"id\":\"f_2\",\"mime\":\"image/jpeg\"}'");
      assert.equal((await decide()).ad,null);
      const blocked=(await ads.dashboard(owner)).campaigns.find(c=>c.id===promotion.id);
      assert.equal(blocked.unavailable,true);
      assert.equal(blocked.impressions,1);
      assert.deepEqual(blocked.placements,bid.placements);
      await db.query("UPDATE p2p_ads SET image='{\"id\":\"f_1\",\"mime\":\"image/jpeg\"}'");
      await event(card.ticket);
      assert.equal((await decide()).ad,null);
      assert.equal((await decide("announcements")).ad,null);
      const reports=(await ads.dashboard(owner)).campaigns.filter(c=>c.id===promotion.id);
      assert.equal(reports.length,1);
      assert.deepEqual([reports[0].impressions,reports[0].reach,reports[0].charges,reports[0].spent],[2,1,1,0.002787]);

      // Existing $10 product versus a newly approved $5 custom ad. All surfaces
      // share one viewer history and each campaign charges this viewer once.
      await ads.change(owner,{id:promotion.id,action:"end"});
      const placements=["market","all-chats","announcements"];
      const product=await approvedBid(ads,owner,{...bid,placements,bidCpm:10,maxPerDay:0});
      const custom=await ads.bid(owner,{...allSlots,placements,bidCpm:2,name:"Test Advertisement",
        assetUrl:assetUrl+"#guaranteed-profit",dailyBudget:1});
      assert.equal(custom.status,"draft");
      const show=async(slot,expected)=>{
        const {ad}=await decide(slot);
        assert.equal(verifyTicket(viewer.id,ad.ticket,false).campaignId,expected);
        assert.ok((await event(ad.ticket)).ok);
      };
      await show("market",product.id);
      await show("all-chats",product.id);
      await ads.change(admin,{id:custom.id,action:"approve"});
      assert.equal((await decide("all-chats")).ad.name,"Test Advertisement","requests alone do not advance rotation");
      await show("market",custom.id);
      await show("announcements",product.id);
      await show("all-chats",custom.id);
      const fresh=await ads.decision({ ...viewer,id:"new-reader" },{slot:"market",device:"desktop"});
      assert.ok(fresh.ad.product,"another viewer starts with the highest bid");
      const rotated=(await ads.dashboard(owner)).campaigns;
      for(const [id,count,cost] of [[custom.id,2,0.002],[product.id,3,0.002787]]){
        const row=rotated.find(c=>c.id===id);
        assert.deepEqual([row.impressions,row.reach,row.charges,row.spent],[count,1,1,cost]);
      }
      {
      for(const id of [custom.id,product.id]) await ads.change(owner,{id,action:"end"});
      await assert.rejects(ads.rates(owner,{inr:80,benchmark:10}));
      await ads.rates(admin,{inr:80,benchmark:10});
      await assert.rejects(ads.bid(owner,{...sample,pricing:"benchmark"}));
      await assert.rejects(ads.bid(owner,{...sample,currency:"INR",fx:81}));
      const phase={...sample,mediaRights:"product",pricing:"benchmark",bidCpm:10,title:"Summer",objective:"Sales",setName:"Main",lifetime:0.01};
      const {name,assetUrl:media,clickThroughUrl:dest,mimeType:mime,width:w,height:h}=sample;
      const main=await approvedBid(ads,owner,{...phase,extras:[{name:name+" 2",assetUrl:media,clickThroughUrl:dest,mimeType:mime,width:w,height:h}]});
      const child=await approvedBid(ads,owner,{...sample,mediaRights:"product",groupId:main.id,placement:"all-chats",setName:"Chat",currency:"INR",fx:80,bidCpm:400});
      await assert.rejects(ads.bid(viewer,{...sample,groupId:main.id}));
      await assert.rejects(ads.bid(owner,{...phase,editId:main.id}));
      const before=(await ads.dashboard(owner)).campaigns;
      assert.equal(before.find(c=>c.id===main.id).ads.length,2);
      assert.equal(before.find(c=>c.id===child.id).cpm,2.961);
      const second={...viewer,id:"second-viewer"};
      const outstanding=await ads.decision(second,{slot:"market",device:"desktop"});
      await show("market",main.id);
      for(const id of ["third","fourth"]){
        const user={...viewer,id};
        const {ad}=await ads.decision(user,{slot:"market",device:"desktop"});
        assert.ok((await ads.event(user,{ticket:ad.ticket,kind:"impression"})).ok);
      }
      await show("all-chats",child.id);
      assert.equal((await ads.event(second,{ticket:outstanding.ad.ticket,kind:"impression"})).ok,false);
      assert.equal((await decide("market")).ad,null);
      await ads.change(owner,{id:main.id,action:"pause"});
      const edited=await ads.bid(owner,{...phase,editId:main.id,title:"Updated"});
      assert.equal(edited.status,"draft");
      await assert.rejects(()=>ads.change(owner,{id:main.id,action:"resume"}));
      await ads.change(admin,{id:main.id,action:"approve"});
      await ads.change(owner,{id:main.id,action:"pause"});
      await ads.change(owner,{id:main.id,action:"duplicate"});
      const after=(await ads.dashboard(owner)).campaigns;
      await ads.change(owner,{id:child.id,action:"end"});
      await db.query('INSERT INTO users (id,active) VALUES ($1,true)',[viewer.id]);
      const filters={countries:["IN"],keywords:[],device:"mobile",audience:{cities:["Mumbai"],os:"android",minAge:25}};
      await ads.audiences(owner,{action:"save",name:"Test",filters});
      await ads.preferences(owner,{country:"IN",personalized:false,interests:[]});
      assert.equal((await ads.dashboard(owner)).saved.length,1);
      assert.equal((await ads.dashboard(viewer)).saved.length,0);
      const targeted=await approvedBid(ads,owner,{...sample,...filters});
      const pick=(os="android")=>ads.decision(viewer,{slot:"market",device:"mobile",os});
      assert.equal((await pick()).ad,null);
      const settings={country:"IN",personalized:true,interests:[],profile:{city:"Mumbai",age:27}};
      await ads.preferences(viewer,settings);
      assert.equal((await pick("ios")).ad,null);
      assert.equal(verifyTicket(viewer.id,(await pick()).ad.ticket,false).campaignId,targeted.id);
      assert.equal((await ads.audiences(owner,{action:"estimate",filters})).estimate,"Under 10");
      await ads.preferences(viewer,{...settings,personalized:false});
      assert.equal((await pick()).ad,null);
      assert.deepEqual((await ads.dashboard(viewer)).preferences.profile,{});
      await ads.activity(viewer,{kind:"view",topic:"music"});
      assert.deepEqual((await ads.dashboard(viewer)).scores,{});
      const auto={country:"",personalized:true,automatic:true,interests:[],profile:{city:"Mumbai",age:27}};
      await ads.preferences(viewer,auto,"127.0.0.1","hi-IN");
      await ads.activity(viewer,{kind:"search",topic:"electronics"});
      await ads.activity(viewer,{kind:"search",topic:"electronics"});
      await assert.rejects(ads.activity(viewer,{kind:"purchase",topic:"electronics"}));
      await assert.rejects(ads.activity(viewer,{kind:"view",topic:"private text"}));
      await purchase(db,viewer.id,"Laptop");
      const autoData=await ads.dashboard(viewer);
      assert.equal(autoData.scores.electronics,13);
      assert.equal(autoData.signals.language,"hindi");
      await ads.change(owner,{id:targeted.id,action:"end"});
      const matched=await approvedBid(ads,owner,{...sample,keywords:["electronics"],audience:{cities:["Mumbai"],languages:["Hindi"],categories:["electronics"]}});
      const learned=await pick();
      assert.match(learned.ad.why,/interests/);
      assert.equal(verifyTicket(viewer.id,learned.ad.ticket,false).campaignId,matched.id);
      await ads.activity(viewer,{kind:"clear"});
      assert.equal((await pick()).ad,null);
      await purchase(db,viewer.id,"Laptop");
      await ads.preferences(viewer,{...auto,personalized:false});
      assert.deepEqual((await ads.dashboard(viewer)).scores,{});
      assert.equal((await pick()).ad,null);
      await ads.change(owner,{id:matched.id,action:"end"});
      const newcomer={...viewer,id:"new-general"};
      const opted={...viewer,id:"new-personalized"};
      assert.equal((await ads.choice(newcomer,{})).needed,true);
      assert.equal((await ads.choice(newcomer,{choice:"general"})).needed,false);
      assert.equal((await ads.choice(newcomer,{choice:"personalized"})).personalized,false);
      assert.equal((await ads.choice(opted,{choice:"personalized"})).automatic,true);
      assert.equal((await ads.choice(opted,{})).needed,false);
      assert.equal((await ads.choice(viewer,{choice:"personalized"})).personalized,false);
      const relevant=await approvedBid(ads,owner,{...sample,keywords:["electronics"],audience:{categories:["electronics"]}});
      const contextual=(context,slot="market")=>ads.decision(newcomer,{slot,device:"desktop",context});
      const offer=await contextual("electronics");
      assert.equal(offer.personalized,false);
      assert.equal(verifyTicket(newcomer.id,offer.ad.ticket,false).campaignId,relevant.id);
      assert.match(offer.ad.why,/marketplace topic/);
      assert.ok(!offer.ad.preview && offer.ad.ticket);
      const ownerReport=async()=>{
        const report=await ads.dashboard(owner);
        const {impressions,clicks,reach,charges,spent,today}=report.campaigns.find(c=>c.id===relevant.id);
        return {impressions,clicks,reach,charges,spent,today,balance:report.account.balanceMicros};
      };
      const beforePreview=await ownerReport();
      const probe={id:relevant.id,device:"mobile",os:"android",slot:"market",viewer:{country:"",personalized:false,interests:[]}};
      assert.equal((await ads.simulate(owner,probe)).eligible,false);
      assert.deepEqual(await ads.simulate(owner,{...probe,context:"electronics"}),{eligible:true,reasons:[]});
      assert.equal((await ads.simulate(owner,{...probe,context:"fashion"})).eligible,false);
      assert.equal((await ads.simulate(owner,{...probe,slot:"all-chats"})).eligible,false);
      assert.equal((await ads.simulate(owner,{...probe,viewer:{...probe.viewer,personalized:true,interests:["electronics"],profile:{categories:["electronics"]}}})).eligible,true);
      await assert.rejects(ads.simulate(viewer,probe));
      const browsing=await ads.decision(owner,{slot:"market",device:"mobile"});
      assert.equal(browsing.ad.preview,true);
      assert.equal(browsing.ad.ticket,undefined);
      assert.equal((await ads.decision(owner,{slot:"market",device:"mobile",context:"fashion"})).ad,null);
      const ownerRequest={slot:"market",device:"mobile",context:"electronics"};
      const preview=(await ads.decision(owner,ownerRequest)).ad;
      assert.equal(preview.preview,true);
      assert.equal(preview.name,sample.name);
      assert.equal(preview.ticket,undefined);
      for(const kind of ["impression","click"]){
        await assert.rejects(ads.event(owner,{ticket:preview.id,kind}));
        await assert.rejects(ads.event(owner,{ticket:offer.ad.ticket,kind}));
      }
      assert.deepEqual(await ownerReport(),beforePreview);
      await ads.change(owner,{action:"pause",id:relevant.id});
      assert.equal((await ads.decision(owner,ownerRequest)).ad,null);
      assert.equal((await ads.simulate(owner,{...probe,context:"electronics"})).eligible,false);
      await ads.change(owner,{action:"resume",id:relevant.id});
      assert.equal((await contextual("fashion")).ad,null);
      assert.equal((await contextual(undefined)).ad,null);
      await assert.rejects(contextual("electronics","all-chats"));
      await assert.rejects(contextual("unfiltered search text"));
      assert.deepEqual((await ads.dashboard(newcomer)).scores,{});
      await ads.change(owner,{id:relevant.id,action:"end"});
      await approvedBid(ads,owner,{...sample,keywords:["electronics"],audience:{excludeInterests:["electronics"]}});
      assert.equal((await contextual("electronics")).ad,null);
      await ads.audiences(owner,{action:"delete",name:"Test"});
      assert.deepEqual((await ads.dashboard(owner)).saved,[]);
      assert.equal(after.find(c=>c.id===main.id).spent,0.008361);
      assert.equal(after.find(c=>c.id===child.id).spent,0);
      const copies=after.filter(c=>c.title==="Updated copy");
      assert.equal(copies.length,2);
      assert.ok(copies.every(c=>c.status==="draft"&&!c.spent&&c.groupId===copies[0].groupId));
      }
      await t.test("Media permissions require review even on a clean scan",async()=>{
        for(const mediaRights of ["product","consent","uncertain",undefined]){
          const result=await ads.bid(owner,{...sample,mediaRights});
          assert.equal(result.status,"draft");
          const item=(await ads.dashboard(admin)).campaigns.find(c=>c.id===result.id);
          if(mediaRights!=="product")assert.match(item.reviewReasons.join(" "),/permission/i);
          await assert.rejects(()=>ads.change(owner,{id:result.id,action:"resume"}));
        }
      });
      await t.test("6B adult and violent media holds and repeat advertiser review",async()=>{
        const seller={...owner,id:"new-test-seller"};
        for(const reason of ["Possible adult imagery","Possible graphic violence"]){
          ads.inspectMedia=async()=>({frames:3,reasons:[reason]});
          const result=await ads.bid(seller,sample);
          assert.equal(result.status,"draft");
          const item=(await ads.dashboard(admin)).campaigns.find(c=>c.id===result.id);
          assert.equal(item.mediaFrames,3);
          assert.ok(item.reviewReasons.includes(reason));
          await ads.change(admin,{id:result.id,action:"reject"});
        }
        ads.inspectMedia=async()=>({frames:1,reasons:[]});
        const next=await ads.bid(seller,sample);
        assert.equal(next.status,"draft");
        const report=await ads.dashboard(admin);
        assert.equal(report.campaigns.find(c=>c.id===next.id).repeatAdvertiser,true);
        assert.ok(report.traffic.cases.some(c=>c.kind==="repeat"&&c.viewer===seller.id));
      });
    }finally{
      await db.query('DROP SCHEMA "' +schema+'" CASCADE');
      await db.destroy();
    }
  });

test("Next-day recommendations across competing categories",
  {skip:!process.env.ADS_TEST_DATABASE_URL},async t=>{
    const url=new URL(process.env.ADS_TEST_DATABASE_URL);
    assert.equal(url.hostname,"127.0.0.1","Only run against an isolated local PostgreSQL");
    const schema="ads_"+randomUUID().replaceAll("-","");
    const db=new DataSource({type:"postgres",url:url.href,schema,entities:[...Object.values(entities),P2PAdEntity],
      extra:{options:"-c search_path="+schema}});
    await db.initialize();
    try{
      await db.query('CREATE SCHEMA "' +schema+'"');
      await db.transaction(async tx=>{
        await tx.query('SET LOCAL search_path TO "' +schema+'"');
        await tx.query(readFileSync("sql/zenad.sql","utf8").replace("BEGIN;","").replace("COMMIT;",""));
      });
      const billing=new BillingService(db), ads=new AdvertisingService(db,billing);
      ads.inspectMedia=async()=>({frames:1,reasons:[]}); // Fixture URLs are offline.

      const categories=["electronics","fashion","music","entertainment"];
      const endsAt=new Date(Date.now()+45*86400000).toISOString();
      const service=new AdvertisingService(db,{prepaid:false,mode:"statement"});
      service.inspectMedia=async()=>({frames:1,reasons:[]}); // Fixture URLs are offline.
      for(const category of categories){
        await approvedBid(service,owner,{...sample,name:"Offer "+category,keywords:[category],audience:{categories:[category]},endsAt});
      }
      for(const [index,category] of categories.entries()){
        await t.test(category+" search, return visits, opt-out and expiry",async()=>{
          const user={...viewer,id:"category-"+category};
          const opts={personalized:true,automatic:true,country:"",interests:[]};
          const pick=async(context)=> (await service.decision(user,{slot:"market",device:"mobile",os:"android",context})).ad;
          await service.preferences(user,opts);
          assert.equal(await pick(),null);
          await service.activity(user,{kind:"search",topic:category});
          const repo=db.getRepository(entities.AdPreferences);
          const {scores}=await repo.findOneByOrFail({userId:user.id});
          assert.equal(scores[category].value,3);
          // Age only this fixture, keeping all four campaigns active.
          const age=async days=>repo.update({userId:user.id},{scores:{[category]:{value:3,at:scores[category].at-days*86400000}}});
          await age(1);
          assert.equal((await service.dashboard(user)).scores[category],2.72);
          assert.equal((await pick()).name,"Offer "+category);
          const other=categories[(index+1)%categories.length];
          assert.equal((await pick(other)).name,"Offer "+other);
          assert.equal((await pick()).name,"Offer "+category);
          await age(7);
          assert.equal((await pick()).name,"Offer "+category);
          await age(12);
          assert.equal(await pick(),null);
          await age(30);
          assert.deepEqual((await service.dashboard(user)).scores,{});
          await service.activity(user,{kind:"search",topic:category});
          await service.preferences(user,{...opts,personalized:false,automatic:false});
          assert.equal(await pick(),null);
          assert.equal((await pick(category)).name,"Offer "+category);
          assert.deepEqual((await service.dashboard(user)).scores,{});
        });
      }
      assert.equal(await db.getRepository(entities.AdImpression).count(),0);

      await db.query("CREATE TABLE p2p_orders(ad_id text,buyer_id text,status text,released_at timestamptz)");
      await db.query("INSERT INTO p2p_orders SELECT 'item',n,'completed',now() FROM generate_series(1,3) n");
      const user={...viewer,id:"feedback-user"};
      await service.preferences(user,{personalized:true,automatic:true,country:"",interests:[]});
      const pick=async()=> (await service.decision(user,{slot:"market",device:"mobile",os:"android"})).ad;
      const topic="electronics";
      for(const listing of ["one","two"])await service.activity(user,{kind:"view",topic,listing});
      for(const kind of ["dwell10","dwell30"])await service.activity(user,{kind,topic});
      const feed=()=>service.feed(user);
      assert.deepEqual((await feed()).recent,["two","one"]);
      assert.deepEqual((await feed()).trending,["item"]);
      assert.equal((await feed()).scores.electronics,8);
      const {ticket}=await pick();
      for(const kind of ["impression","click","click"])assert.ok((await service.event(user,{ticket,kind})).ok);
      assert.equal((await feed()).scores.electronics,13);
      await service.feedback(user,{ticket,action:"negative"});
      assert.equal((await feed()).scores.electronics,3);
      assert.equal(await pick(),null);
      await service.feedback(user,{ticket,action:"report"});
      assert.equal(await db.getRepository(entities.AdImpression).countBy({reported:true}),1);
      await service.feedback(user,{ticket,action:"reset"});
      assert.deepEqual((await feed()).scores,{});
      assert.deepEqual((await feed()).recent,[]);
      await service.activity(user,{kind:"search",topic});
      const next=await pick();
      await service.event(user,{ticket:next.ticket,kind:"impression"});
      await service.feedback(user,{ticket:next.ticket,action:"skip"});
      assert.equal((await feed()).scores.electronics,2);
      assert.equal(await pick(),null);
      await t.test("Phase 3 attributed sales, exclusions, privacy and seller boundaries",async()=>{
        const {convert,history,intent,totals,optimize}=require(out+"/advertising/conversions.js");
        const shopper={...viewer,id:"phase3-buyer"};
        const buyer=shopper.id,seller=owner.id,listing="item3",day=86400000;
        const event={buyer,seller,listing,product:"Laptop"};
        const [one,two]=await db.getRepository(entities.AdCampaign).find();
        const promo={...one,campaign:{...one.campaign,product:{id:listing,title:"Laptop"}}};
        const progress=async()=>history(db,buyer,new Date());
        const add=kind=>convert(db,{...event,kind});
        await add("view");
        assert.equal((await progress()).length,0);
        await service.choice(shopper,{choice:"personalized"});
        const impression=async(row,age,click)=>db.getRepository(entities.AdImpression).insert({
          id:randomUUID(),viewerId:buyer,campaignId:row.id,listingId:listing,seen:new Date(Date.now()-age*day),
          costMicros:1000,clicked:click,clickedAt:click?new Date(Date.now()-age*day):null});
        await impression(one,4,true);
        await impression(two,.5,false);
        for(const kind of ["view","cart","lead"])await add(kind);
        const targeted=async retarget=>intent({...promo,campaign:{...promo.campaign,retarget}},await progress(),Date.now()).eligible;
        for(const type of ["viewers","clickers","contacts"])assert.equal(await targeted(type),true);
        assert.equal(await targeted("cart"),false);
        await db.query("UPDATE ad_conversions SET at=now()-interval '2 hours' WHERE kind='cart'");
        assert.equal(await targeted("cart"),true);
        await add("remove");
        assert.equal(await targeted("cart"),false);
        await convert(db,{...event,kind:"checkout",source:"o1"});
        const purchase={...event,kind:"purchase",amount:123.45,source:"o1"};
        await Promise.all([convert(db,purchase),convert(db,purchase)]);
        assert.equal(await targeted("all"),false);
        assert.equal(intent({...promo,campaign:{...promo.campaign,retarget:"buyers",product:{id:"another"}}},await progress(),Date.now()).eligible,true);
        const metrics=async()=>totals(db,[one.id,two.id]);
        const result=(await metrics()).get(one.id);
        assert.deepEqual(result,{views:1,carts:1,leads:1,checkouts:1,purchases:1,direct:1,revenue:123.45});
        assert.equal((await service.dashboard(owner)).campaigns.find(c=>c.id===one.id).conversions.revenue,123.45);
        const sales={...promo,campaign:{...promo.campaign,objective:"Sales"}};
        assert.ok(optimize(sales,.4,result,30,2,1,0)>optimize(sales,.4,undefined,30,2,1,0));
        await db.query("UPDATE ad_impressions SET seen=now()-interval '9 days', \"clickedAt\"=now()-interval '8 days' WHERE \"viewerId\"=$1 AND clicked",[buyer]);
        await convert(db,{...purchase,source:"o2"});
        assert.equal((await metrics()).get(two.id).direct,0);
        await convert(db,{...purchase,source:"o3",seller:"another-seller"});
        await convert(db,{...purchase,source:"o4",ordered:Date.now()-day});
        await db.query("UPDATE ad_impressions SET seen=now()-interval '9 days' WHERE \"viewerId\"=$1",[buyer]);
        await convert(db,{...purchase,source:"o5"});
        assert.equal((await metrics()).get(two.id).purchases,1);
        await service.preferences(shopper,{country:"",interests:[],personalized:false,automatic:false});
        assert.deepEqual(await progress(),[]);
        assert.equal((await metrics()).get(one.id).purchases,1);
      });
      await t.test("Phase 4 consent thresholds, lookalikes, prediction, sequencing and hourly refresh",async()=>{
        const {Learner}=require(out+"/advertising/predictions.js");
        const {intent}=require(out+"/advertising/conversions.js");
        const engine=new Learner(),at=Date.now();
        await db.query(`INSERT INTO ad_preferences ("userId",personalized,automatic)
          SELECT 'sample'||n,true,n<20 FROM generate_series(1,20) n`);
        await db.query(`INSERT INTO ad_conversions (id,buyer,seller,listing,kind,topic,at)
          SELECT 'sample'||n||x.listing||x.kind,'sample'||n,'shop',x.listing,x.kind,x.topic,now()-x.age*interval '1 day'
          FROM generate_series(1,20) n CROSS JOIN (VALUES
          ('laptop','view','electronics',12),('laptop','cart','electronics',11),
          ('laptop','purchase','electronics',10),('mouse','purchase','mobile accessories',8),
          ('bag','purchase','fashion',6)) AS x(listing,kind,topic,age) WHERE listing<>'bag' OR n<=4`);
        const cold=await engine.get(db,at);
        assert.equal(cold.updated,at);
        assert.equal(cold.audience("shop"),false);
        await db.query("UPDATE ad_preferences SET automatic=true WHERE \"userId\"='sample20'");
        assert.equal(await engine.get(db,at+1000),cold);
        const model=await engine.get(db,at+3600001);
        assert.equal(model.audience("shop"),true);
        const pref={automatic:true,personalized:true,scores:{electronics:{value:10,at}}};
        const event={seller:"shop",listing:"laptop",kind:"cart",at:new Date(at)};
        const visitor=model.predict(pref,[event],at);
        assert.equal(visitor.similar("shop"),true);
        assert.equal(visitor.similar("other"),false);
        assert.deepEqual(visitor.peers,["mouse"]);
        assert.deepEqual(visitor.next,[]);
        assert.ok(visitor.estimate("laptop")>.5);
        const row={ownerId:"shop",id:"x",campaign:{objective:"Sales",product:{id:"mouse",title:"Mouse"},targeting:{keywords:[]},retarget:"lookalike"}};
        assert.equal(intent(row,[event],at,visitor.similar("shop")).eligible,true);
        assert.ok(visitor.score(row,.1,0)>.1);
        assert.equal(cold.predict(pref,[event],at).score(row,.1,0),.1);
        const buyer=model.predict(pref,[{...event,kind:"purchase"}],at);
        assert.equal(buyer.similar("shop"),false);
        assert.deepEqual(buyer.next,["mouse"]);
        assert.equal(model.predict({...pref,automatic:false},[event],at),undefined);
        assert.equal(model.predict({...pref,scores:{}},[],at).similar("shop"),false);
        engine.invalidate();
        await db.query("UPDATE ad_preferences SET automatic=false WHERE \"userId\"='sample20'");
        assert.equal((await engine.get(db,at)).audience("shop"),false);
      });
      await t.test("Phase 5 signed auto bids, creative receipts, shared limits and competing confirmations",async()=>{
        const optimization={autoBid:true,protect:true,creative:true,timing:true,goal:"clicks",pool:.01};
        const input={...sample,endsAt,placement:"all-chats",optimization,pricing:"metaReach",bidCpm:10,dailyBudget:1};
        const root=await approvedBid(service,owner,input);
        await assert.rejects(()=>service.bid(owner,{...input,groupId:root.id}));
        const child=await approvedBid(service,owner,{...input,groupId:root.id,optimization:{...optimization,pool:undefined}});
        const report=async()=> (await service.dashboard(owner)).campaigns.filter(x=>x.groupId===root.id);
        const sets=await report();
        assert.equal(sets.length,2);
        assert.equal(sets.reduce((s,x)=>s+x.delivery.cap,0),10000);
        const readers=Array.from({length:10},(_,i)=>({...viewer,id:"smart-"+i}));
        const bids=await Promise.all(readers.map(async u=>{
          const {ad}=await service.decision(u,{slot:"all-chats",device:"mobile"});
          assert.ok(ad);
          const receipt=verifyTicket(u.id,ad.ticket,false);
          assert.ok(receipt.quoted>0&&receipt.quoted<=5000);
          assert.ok(receipt.creativeId);
          return {u,ticket:ad.ticket,receipt};
        }));
        const broken=bids[0].ticket.split(".");
        broken[4]="1";
        await assert.rejects(()=>service.event(bids[0].u,{kind:"impression",ticket:broken.join(".")}));
        const results=await Promise.all(bids.map(({u,ticket})=>service.event(u,{kind:"impression",ticket})));
        assert.ok(results.some(r=>r.ok)&&results.some(r=>!r.ok));
        for(const [i,r] of results.entries())if(r.ok){
          const {receipt,u,ticket}=bids[i];
          const item=await db.getRepository(entities.AdImpression).findOneByOrFail({id:receipt.id});
          assert.equal(item.creativeId,receipt.creativeId);
          assert.equal(item.costMicros,receipt.quoted);
          assert.ok((await service.event(u,{ticket,kind:"impression"})).ok);
        }
        const spent=await report();
        assert.ok(spent.every(x=>x.delivery.poolSpent<=10000&&x.delivery.today<=5000));
        await service.change(owner,{id:child.id,action:"pause"});
        assert.equal((await report()).find(x=>x.id===root.id).delivery.cap,10000);
        await service.change(owner,{id:root.id,action:"pause"});
        await service.bid(owner,{...input,editId:root.id,optimization:undefined});
        assert.ok((await report()).every(x=>!x.delivery||!x.delivery.pool));
        // Mature results from a previous UTC day must hold a fresh budget without changing billing.
        const guarded=await approvedBid(service,owner,{...input,placement:"announcements",optimization:{...optimization,pool:undefined},
          extras:[{name:"Alternate",assetUrl:sample.assetUrl,clickThroughUrl:sample.clickThroughUrl,mimeType:sample.mimeType,width:900,height:600}]});
        const row=await db.getRepository(entities.AdCampaign).findOneByOrFail({id:guarded.id});
        const ids=row.campaign.creatives.map(a=>a.id);
        await db.query(`INSERT INTO ad_impressions (id,"campaignId","creativeId","viewerId","costMicros",seen)
          SELECT 'guard'||n,$1,CASE WHEN n<=250 THEN $2 ELSE $3 END,'guard'||n,1000,now()-interval '2 days'
          FROM generate_series(1,500) n`,[row.id,...ids]);
        const check=async()=> (await service.dashboard(owner)).campaigns.find(c=>c.id===row.id).delivery;
        assert.equal((await check()).stopped,true);
        const show=()=>service.decision({...viewer,id:"guard-check"},{slot:"announcements",device:"mobile"});
        assert.equal((await show()).ad,null);
        await db.query('UPDATE ad_impressions SET clicked=true WHERE "creativeId"=$1',[ids[0]]);
        const plan=await check();
        assert.equal(plan.stopped,false);
        assert.ok(plan.creative[ids[0]]>plan.creative[ids[1]]);
        assert.ok(plan.fraction>0&&plan.fraction<=1);
        assert.ok((await show()).ad);

      });
    }finally{
      await db.query('DROP SCHEMA "'+schema+'" CASCADE');
      await db.destroy();
    }
  });

test("Phase 4 ranks by objective, respects fatigue and falls back without model evidence",()=>{
 const {Model}=require(out+"/advertising/predictions.js");
 const model=new Model([
   {kind:"click",source:"A",n:"40",target:"",hits:"25"},
   {kind:"sale",source:"A",n:"40",target:"",hits:"2"},
   {kind:"click",source:"B",n:"40",target:"",hits:"12"},
   {kind:"sale",source:"B",n:"40",target:"",hits:"10"},
 ],Date.now());
 const p=model.predict({automatic:true,personalized:true,scores:{}},[],Date.now());
 const score=(id,objective,views=0)=>p.score({id,campaign:{objective,product:{id:"demo",title:"Laptop"},targeting:{keywords:[]}}},.4,views);
 assert.ok(score("A","Traffic")>score("B","Traffic"));
 assert.ok(score("A","Sales")<score("B","Sales"));
 assert.ok(score("A","Traffic",3)<score("A","Traffic"));
 assert.equal(score("unseen","Traffic"),.4);
});

test("Phase 5 budget distribution, exploration, timing, protection and currency-aware targets",()=>{
 const {allocate,bidPrice,creativeWeight,pace,evaluate}=require(out+"/advertising/optimization.js");
 const shares=allocate(1000,[{id:"A",cap:400,weight:2},{id:"B",cap:700,weight:1},{id:"C",cap:250,weight:.5}]);
 assert.deepEqual([...shares.values()],[400,400,200]);
 assert.ok(bidPrice(1000,.1,1)<bidPrice(1000,.9,1));
 assert.equal(bidPrice(1000,1,2),1000);
 assert.equal(creativeWeight({shown:10,clicks:0}),5);
 assert.ok(creativeWeight({shown:300,clicks:30})>creativeWeight({shown:300,clicks:0}));
 const noon=new Date("2026-01-01T12:00:00Z");
 const buckets=Array.from({length:24},(_,h)=>({shown:100,clicks:h<12?0:10}));
 assert.ok(pace(buckets,noon)<.5);
 assert.equal(pace([],noon),undefined);
 const c={currency:"INR",fx:85,optimization:{goal:"roas",target:4,protect:true}};
 const s={spent:1e6,shown:500,revenue:680,orders:2};
 assert.equal(evaluate(c,s,85).weight,2);
 assert.equal(evaluate(c,{...s,revenue:0},85).stopped,true);
 assert.equal(evaluate(c,{...s,revenue:0,shown:499},85).stopped,false);
 assert.equal(evaluate(c,{...s,revenue:0},0).stopped,false);
 assert.equal(evaluate({...c,optimization:{goal:"cpa",target:42.5}},s,85).weight,1);
});

test("Fresh audience targeting without shopping history",
  {skip:!process.env.ADS_TEST_DATABASE_URL},async t=>{
    const url=new URL(process.env.ADS_TEST_DATABASE_URL);
    assert.equal(url.hostname,"127.0.0.1","Only run against an isolated local PostgreSQL");
    const schema="ads_"+randomUUID().replaceAll("-","");
    const db=new DataSource({type:"postgres",url:url.href,schema,entities:[...Object.values(entities),P2PAdEntity],
      extra:{options:"-c search_path="+schema}});
    await db.initialize();
    try{
      await db.query('CREATE SCHEMA "' +schema+'"');
      await db.transaction(async tx=>{
        await tx.query('SET LOCAL search_path TO "' +schema+'"');
        await tx.query(readFileSync("sql/zenad.sql","utf8").replace("BEGIN;","").replace("COMMIT;",""));
      });
      const service=new AdvertisingService(db,{mode:"statement",prepaid:false});
      service.inspectMedia=async()=>({frames:1,reasons:[]});
      const request={slot:"market",device:"mobile",os:"android"};
      let sequence=0;
      async function check(label,expected,settings,changes={}){
        await t.test(label,async()=>{
          const user={...viewer,id:"fresh-"+(++sequence)};
          if(settings)await service.preferences(user,settings);
          const result=await service.decision(user,{...request,...changes});
          assert.equal(result.ad?verifyTicket(user.id,result.ad.ticket,false).campaignId:null,expected);
        });
      }
      const profile={city:"Ahmedabad",state:"Gujarat",age:27,language:"Gujarati",categories:["electronics"]};
      const base={country:"IN",personalized:true,interests:[],profile};
      const strict=await approvedBid(service,owner,{...sample,name:"Laptop",countries:["IN"],device:"mobile",
        audience:{cities:["Ahmedabad"],states:["Gujarat"],languages:["Gujarati"],os:"android",
          minAge:25,maxAge:35,categories:["electronics"],excludeInterests:["fashion"]}});
      await check("No preferences yet",null);
      await check("Search cannot bypass missing demographics",null,null,{context:"electronics"});
      await check("Exact match without history",strict.id,base);
      for(const age of [24,25,35,36])await check("Age "+age,age>=25&&age<=35?strict.id:null,{...base,profile:{...profile,age}});
      for(const [key,value] of Object.entries({city:"Surat",state:"Punjab",language:"Hindi",categories:["fashion"],age:undefined}))
        await check("Mismatch or unknown: "+key,null,{...base,profile:{...profile,[key]:value}});
      await check("Different country",null,{...base,country:"US"});
      await check("Excluded interest overrides inclusion",null,{...base,interests:["fashion"]});
      await check("Different OS",null,base,{os:"ios"});
      await check("Different device",null,base,{device:"desktop"});
      await check("Personalization off",null,{...base,personalized:false});
      await service.change(owner,{id:strict.id,action:"end"});
      const contextual=await approvedBid(service,owner,{...sample,name:"Laptop offer",keywords:["electronics"],audience:{categories:["electronics"]}});
      await check("No category signal",null);
      await check("Electronics search without history",contextual.id,null,{context:"electronics"});
      await check("Unrelated search",null,null,{context:"fashion"});
      await check("Current search with personalization off",contextual.id,{country:"",personalized:false,interests:[]},{context:"electronics"});
      const fashion=await approvedBid(service,owner,{...sample,name:"Shoe offer",keywords:["fashion"],audience:{categories:["fashion"]}});
      await check("Competing ads: shoes",fashion.id,null,{context:"fashion"});
      await check("Competing ads: laptop",contextual.id,null,{context:"electronics"});
      const general=await approvedBid(service,owner,{...sample,name:"General offer",keywords:[]});
      await check("General fallback on first open",general.id);
      assert.equal(await db.getRepository(entities.AdImpression).count(),0);
    }finally{
      await db.query('DROP SCHEMA "' +schema+'" CASCADE');
      await db.destroy();
    }
  });
