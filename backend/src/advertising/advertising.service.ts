import { reachCeiling } from "./pricing";
import {operations} from "./operations";
import {scanCampaign} from "./media-safety";
import {checkNetwork,logCase,protection,reviewTraffic} from "./traffic";
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import {plans,delivery} from "./optimization";
import {Learner} from "./predictions";
import {convert,forget,history,intent,totals as conversionTotals,optimize,empty} from "./conversions";
import {P2PAdEntity} from "../database/entities/p2p.entity";
import {campaignTopics,learn,rank,topic,activity,decay,detect,effective,record} from "./signals";
import { filters, matches, potential, profileSchema, system } from "./audience";
import { randomUUID } from "node:crypto";
import { DataSource, In, JsonContains, MoreThanOrEqual } from "typeorm";
import { z } from "zod";
import type { User } from "../common/contract";
import { AdTraffic, AdRates, AdCampaign, AdImpression, AdPreferences, Advertiser } from "../database/entities/advertising.entity";
import { input, auction, campaignPlacements, country, createBid, createPromotion, parse, placement, price, promotionInput, verifyTicket } from "./auction";
import { resolvePromotion, unavailable, unavailablePromotions } from "./products";
import { BillingService } from "./billing.service";

// Use the same clock on every API host, including after waiting for billing locks.
async function adTime(db: Pick<DataSource,"query">): Promise<Date> {
  const [row] = await db.query("SELECT clock_timestamp() AS instant");
  return row.instant;
}

const day = 86400000;
const midnight = (now: Date) => new Date(Math.floor(now.getTime() / day) * day);
const campaignId = z.string().uuid().or(z.string().regex(/^camp_[a-f0-9-]{36}$/));
const prefs = z.object({
  automatic:z.boolean().default(false), profile:profileSchema.optional(),
  country: country.or(z.literal("")), personalized: z.boolean(),
  interests: z.array(z.string().trim().toLowerCase().min(1).max(48)).max(30),
}).strict();
const admin = (user: User) => {
  if (user.role !== "admin") throw new ForbiddenException("Administrator access required");
};

@Injectable()
export class AdvertisingService {
  private readonly learner=new Learner();
  constructor(private readonly db: DataSource, private readonly billing: BillingService) {}

  async ensureAccount(u: User) {
    const repo = this.db.getRepository(Advertiser);
    const account = await repo.findOneBy({userId:u.id});
    if (account?.status === "rejected") throw new ForbiddenException("Advertising is disabled for this account.");
    if (!account) {
      // Concurrent Promote requests share one wallet. Never overwrite a business name or balance.
      const company = u.name.trim().slice(0,80) || u.username || "Seller";
      await repo.createQueryBuilder().insert().values({userId:u.id, company, status:"approved"}).orIgnore().execute();
    } else if (account.status === "pending") {
      await repo.update({userId:u.id, status:"pending"}, {status:"approved"});
    }
    return {ok:true};
  }

  // An existing preference (including a general-only choice) always wins across devices.
  async choice(u:User,raw:unknown){
    const {choice}=parse(z.object({choice:z.enum(["general","personalized"]).optional()}).strict(),raw);
    const repo=this.db.getRepository(AdPreferences);
    if(choice){
      const consent=choice==="personalized";
      await repo.createQueryBuilder().insert().values({userId:u.id,personalized:consent,automatic:consent})
        .orIgnore().execute();
    }
    const pref=await repo.findOne({where:{userId:u.id},select:{userId:true,personalized:true,automatic:true}});
    return {needed:!pref,personalized:!!pref?.personalized,automatic:!!pref?.automatic};
  }

  async preferences(u: User, raw: unknown, ip?:string, language?:string) {
    const value = parse(prefs, raw);
    const automatic=value.personalized&&value.automatic;
    await this.db.transaction(async tx=>{
    await tx.getRepository(AdPreferences).upsert({
      ...value, automatic, signals:automatic?detect(ip,language):{}, ...(automatic?{}:{scores:{},learning:{}}), profile:value.personalized?value.profile??{}:{}, userId:u.id, interests: value.personalized ? [...new Set(value.interests)] : [],
    }, ["userId"]);
    if(!automatic)await forget(tx,u.id);
    });
    if(!automatic)this.learner.invalidate();
    return {ok:true};
  }

  async activity(u:User,raw:unknown){
    if(z.object({kind:z.literal("clear")}).strict().safeParse(raw).success){
      await this.db.transaction(async tx=>{await tx.update(AdPreferences,{userId:u.id},{scores:{},learning:{}});await forget(tx,u.id);});
      this.learner.invalidate();
    }else{
      const productView=z.object({kind:z.literal("productView"),listing:z.string().regex(/^[\w-]{1,40}$/)}).strict().safeParse(raw);
      if(productView.success){
        const item=await this.db.getRepository(P2PAdEntity).findOneBy({id:productView.data.listing,side:"sell",online:true});
        if(item)await convert(this.db,{buyer:u.id,seller:item.merchantId,listing:item.id,kind:"view",product:item.product});
        return {ok:true};
      }
      const {kind,topic,listing}=parse(activity,raw);
      await record(this.db,u.id,kind,topic,listing);
    }
    return {ok:true};
  }

  async feed(u:User){
    const [pref,now,trending]=await Promise.all([
      this.db.getRepository(AdPreferences).findOneBy({userId:u.id}),adTime(this.db),
      this.db.query(`SELECT ad_id id FROM p2p_orders WHERE status='completed'
        AND released_at>now()-interval '7 days' GROUP BY ad_id HAVING count(DISTINCT buyer_id)>=3
        ORDER BY count(*) DESC,ad_id LIMIT 100`)
    ]);
    const at=now.getTime(),base={trending:trending.map((r:{id:string})=>r.id)};
    if(!pref?.automatic||!pref.personalized)return base;
    const h=pref.learning;
    const [model,past]=await Promise.all([this.learner.get(this.db,at),history(this.db,u.id,now)]);
    const predicted=model.predict(pref,past,at);
    return {...base,peers:predicted?.peers,next:predicted?.next,scores:decay(pref.scores,at),
      recent:(h.recent??[]).filter(x=>at-x.at<30*day).map(x=>x.id),
      muted:Object.entries(h.muted??{}).filter(([,until])=>until>at).map(([k])=>k),
      purchased:Object.entries(h.purchases??{}).filter(([,v])=>at-v.at<30*day)
        .sort((a,b)=>b[1].count-a[1].count).map(([k])=>k)};
  }

  async feedback(u:User,raw:unknown){
    const {ticket,action,privateMedia}=parse(z.object({privateMedia:z.boolean().optional(),ticket:z.string().max(256),
      action:z.enum(["hide","negative","interested","similar","skip","report","reset"])}).strict(),raw);
    const {id,campaignId}=verifyTicket(u.id,ticket,true);
    const result=await this.db.transaction(async tx=>{
      const lock={mode:"pessimistic_write" as const};
      const row=await tx.findOne(AdCampaign,{where:{id:campaignId},lock});
      const seen=await tx.findOne(AdImpression,{where:{id,campaignId,viewerId:u.id},lock});
      if(!row||row.ownerId===u.id)throw new NotFoundException();
      if(action==="report"&&privateMedia&&(row.status==="active"||row.status==="paused"||row.status==="draft")){
        if(!await tx.existsBy(AdTraffic,{id:"private:"+id})){
          await logCase(tx,u.id,campaignId,id,"private","Private media or missing consent");
          row.status=row.campaign.status="draft";
          row.campaign.reviewReasons=[...new Set([...(row.campaign.reviewReasons??[]),"Private media complaint — verify consent before approval"])];
          await tx.save(row);
        }
      }else if(action==="report"&&row.status==="active"){
        await logCase(tx,u.id,campaignId,id,"report","Viewer report");
        const [reports]=await tx.query("SELECT count(distinct viewer) n FROM ad_traffic WHERE kind='report' AND state='pending' AND campaign=$1",[campaignId]);
        if(reports.n>=3){
          row.status=row.campaign.status="draft";
          row.campaign.reviewReasons=["Reported by multiple viewers"];
          await tx.save(row);
        }
      }
      if(!seen&&action==="report")return {ok:true};
      if(!seen)throw new NotFoundException();
      if(action==="report")seen.reported=true;
      if(action==="skip"&&(seen.clicked||seen.feedback))return {ok:true};
      if(action==="skip"&&!await tx.existsBy(AdPreferences,{userId:u.id,automatic:true,personalized:true}))return {ok:true};
      const prior=seen.feedback;
      if(action!=="reset")seen.feedback=action;
      await tx.save(seen);
      await tx.createQueryBuilder().insert().into(AdPreferences).values({userId:u.id}).orIgnore().execute();
      const pref=await tx.findOneOrFail(AdPreferences,{where:{userId:u.id},lock});
      const at=(await adTime(tx)).getTime(),key=campaignTopics(row.campaign)[0],h=pref.learning;
      if(action==="reset"){
        pref.scores={};pref.learning={};await forget(tx,u.id);
      }else{
        const group=row.campaign.groupId??row.id;
        if(action==="hide"||action==="report"||action==="negative")
          h.hidden=[...new Set([group,...h.hidden??[]])].slice(0,200);
        if(action==="skip"){
          h.cooldown=Object.fromEntries(Object.entries(h.cooldown??{}).filter(([,v])=>v>at));
          h.cooldown[group]=at+30*60000;
        }
        if(key&&pref.personalized&&pref.automatic){
          if(action==="negative")(h.muted??={})[key]=at+7*day;
          if(!prior&&action!=="hide"&&action!=="report")learn(pref,action,key,at);
        }
      }
      await tx.update(AdPreferences,{userId:u.id},{learning:pref.learning,scores:pref.scores});
      return {ok:true,learning:pref.personalized&&pref.automatic};
    });
    if(action==="reset")this.learner.invalidate();
    return result;
  }

  async audiences(u:User,raw:unknown){
    const name=z.string().trim().min(1).max(60);
    const req=parse(z.discriminatedUnion("action",[
      z.object({action:z.literal("estimate"),filters}).strict(),
      z.object({action:z.literal("save"),name,filters}).strict(),
      z.object({action:z.literal("delete"),name}).strict()
    ]),raw);
    if(req.action==="estimate"){
      const accounts=await this.db.query(`SELECT coalesce(p.country,'') country, coalesce(p.personalized,false) personalized,
        p.profile,p.automatic,p.signals,p.scores, coalesce(p.interests,'{}') interests FROM users u
        LEFT JOIN ad_preferences p ON p."userId"=u.id WHERE u.active AND u.id<>$1`,[u.id]);
      const now=(await adTime(this.db)).getTime();
      const n=accounts.filter((v:AdPreferences)=>potential(req.filters,effective(v,now)!)).length;
      return {estimate:n<10?"Under 10":Math.floor(n/10)*10+"–"+(Math.floor(n/10)*10+9)};
    }
    return this.db.transaction(async tx=>{
      await tx.createQueryBuilder().insert().into(AdPreferences).values({userId:u.id}).orIgnore().execute();
      const row=await tx.findOneOrFail(AdPreferences,{where:{userId:u.id},lock:{mode:"pessimistic_write"}});
      const saved=row.saved.filter(s=>s.name.toLowerCase()!==req.name.toLowerCase());
      if(req.action==="save")saved.push({name:req.name,filters:req.filters});
      if(saved.length>30)throw new BadRequestException("Save up to 30 audiences");
      await tx.update(AdPreferences,{userId:u.id},{saved});
      return {saved};
    });
  }

  async rates(u:User,raw:unknown) {
    admin(u);
    const rate=z.number().min(0).max(999.99).refine(n=>Math.abs(n*100-Math.round(n*100))<1e-7);
    const rates=parse(z.object({inr:rate.refine(n=>!n||n>=1),benchmark:rate}).strict(),raw);
    await this.db.getRepository(AdRates).upsert({id:"global",rates},["id"]);
    return {ok:true};
  }

  private async getRates(){
    return (await this.db.getRepository(AdRates).findOneBy({id:"global"}))?.rates ?? {inr:0,benchmark:0};
  }

  private inspectMedia=scanCampaign;
  async bid(u: User, body: unknown) {
    const {editId,groupId,extras,mediaRights,...raw}=parse(z.object({
      mediaRights:z.enum(["product","consent","uncertain"]).optional(), editId:campaignId.optional(), groupId:campaignId.optional(),
      extras:z.array(input.pick({name:true,assetUrl:true,clickThroughUrl:true,mimeType:true,width:true,height:true,durationSeconds:true})).max(9).optional()
    }).passthrough(),body);
    const rates=await this.getRates();
    if(raw.currency==="INR" && (!rates.inr || raw.fx!==rates.inr))
      throw new BadRequestException("INR rate changed. Refresh and check your budget.");
    if(raw.pricing==="benchmark" && (!rates.benchmark || raw.bidCpm!==rates.benchmark || raw.currency==="INR"))
      throw new BadRequestException("Benchmark changed. Refresh and check the rate.");
    const product = raw && typeof raw === "object" && "productId" in raw ? parse(promotionInput,raw) : null;
    const row = product
      ? createPromotion(product,await resolvePromotion(this.db.manager,u.id,product.productId,product.photoId))
      : createBid(u.id,raw);
    if(!product&&raw.retarget&&raw.retarget!=="all")throw new BadRequestException("Retargeting requires a marketplace product");
    const automation=row.campaign.optimization;
    if(automation){
      if(!product&&["cpa","roas","sales","leads"].includes(automation.goal))
        throw new BadRequestException("Choose a marketplace product to optimize conversions");
      if(automation.goal==="roas"&&!rates.inr)throw new BadRequestException("Set an INR rate before targeting ROAS");
      if(automation.pool&&Math.floor(Math.round(automation.pool*100)*1e6/Math.round((row.campaign.fx??1)*100))<price(row.campaign))throw new BadRequestException("Shared budget must cover a new viewer");
    }
    await this.ensureAccount(u);
    if(product && extras?.length) throw new BadRequestException("Use a separate set for product ads");
    for(const extra of extras??[]){
      const next=createBid(u.id,{...raw,durationSeconds:undefined,...extra});
      row.campaign.creatives.push({...next.campaign.creatives[0],campaignId:row.id});
      if(next.status==="draft"){
        row.status=row.campaign.status="draft";
        row.campaign.reviewReasons.push(...next.campaign.reviewReasons);
      }
    }
    const inspection=await this.inspectMedia(this.db.manager,row);
    return this.db.transaction(async tx=>{
      const lock={mode:"pessimistic_write" as const};
      const reasons=row.campaign.reviewReasons;
      reasons.push(...inspection.reasons);
      if(mediaRights==="consent")reasons.push("Personal media declared — verify permission from everyone shown");
      else if(mediaRights!=="product")reasons.push("Permission unconfirmed — verify media rights before approval");
      if(await tx.countBy(AdCampaign,{ownerId:u.id,status:"rejected",campaign:JsonContains({creatives:[{enabled:true}]})})>=2)
        reasons.push("Advertiser has multiple rejected ads");
      // A clean scan never grants permission to deliver.
      row.status=row.campaign.status="draft";
      const previous=editId ? await tx.findOne(AdCampaign,{where:{id:editId,ownerId:u.id},lock}):null;
      if(editId && previous?.status!=="paused") throw new BadRequestException("Pause the ad set before editing");
      const parent=previous ? previous.campaign.groupId : groupId;
      const c:AdCampaign["campaign"]=row.campaign;
      c.mediaFrames=inspection.frames;
      if(parent){
        if(automation?.pool)throw new BadRequestException("Set the shared budget on the first ad set");
        const root=await tx.findOne(AdCampaign,{where:{id:parent,ownerId:u.id},lock});
        if(!root || root.campaign.groupId) throw new NotFoundException();
        c.groupId=parent;
        c.title=root.campaign.title??root.campaign.name;
        c.objective=root.campaign.objective??"Awareness";
      }
      if(previous){
        row.id=c.id=previous.id;
        for(const ad of c.creatives) ad.campaignId=row.id;
        previous.placement=row.placement;
        previous.campaign=c;
        previous.status="draft";
        c.status=previous.status;
        await tx.save(previous);
        return {id:previous.id,status:previous.status,startsAt:c.startsAt};
      }
      await tx.insert(AdCampaign,row);
    return {id:row.id,status:row.status,startsAt:row.campaign.startsAt};
    });
  }

  async change(u: User, raw: unknown) {
    const { id, action, priority } = parse(z.object({
      id:campaignId, action:z.enum(["duplicate","approve","reject","pause","resume","end"]),
      priority:z.number().int().min(0).max(1000).optional(),
    }).strict(), raw);
    return this.db.transaction(async tx => {
      const row = await tx.findOne(AdCampaign,{where:{id},lock:{mode:"pessimistic_write"}});
      if (!row || (u.role !== "admin" && row.ownerId !== u.id)) throw new NotFoundException();
      if(action==="duplicate"){
        if(row.ownerId!==u.id || row.campaign.groupId) throw new NotFoundException();
        const sets=[row,...await tx.find(AdCampaign,{where:{ownerId:u.id,campaign:JsonContains({groupId:id})}})];
        if(sets.some(s=>s.status==="draft"||s.status==="rejected"||s.campaign.reviewReasons?.length))
          throw new BadRequestException("Copy reviewed ads individually for a new review");
        const root=randomUUID();
        for(const set of sets){
          const key=set===row?root:randomUUID();
          const c=set.campaign;
          await tx.insert(AdCampaign,{id:key,ownerId:u.id,placement:set.placement,status:"draft",
            campaign:{...c,id:key,groupId:set===row?undefined:root,title:((row.campaign.title??row.campaign.name)+" copy").slice(0,90),
              status:"draft",priority:50,creatives:c.creatives.map(a=>({...a,id:randomUUID(),campaignId:key}))}});
        }
        return {ok:true};
      }
      if (action === "approve" || action === "reject") admin(u);
      const allowed = {
        draft:["approve","reject","end"], active:["pause","end"], paused:["resume","end"], rejected:[], ended:[],
      };
      if (!(allowed[row.status] as string[]).includes(action)) throw new BadRequestException("Campaign status changed");
      if (action === "approve" || action === "resume") {
        if ((await unavailablePromotions(tx,[row])).size) throw new BadRequestException(unavailable);
        if (Date.parse(row.campaign.endsAt!) <= (await adTime(tx)).getTime()) throw new BadRequestException("Campaign expired");
        if (action === "approve") row.campaign.priority = priority ?? 50;
      }
      if(action==="approve"||action==="reject")await tx.query("UPDATE ad_traffic SET state='reviewed',reviewer=$1,resolved=now() WHERE campaign=$2 AND kind IN ('report','private') AND state='pending'",[u.id,row.id]);
      const target = {approve:"active", reject:"rejected", pause:"paused", resume:"active", end:"ended"} as const;
      row.status = target[action];
      row.campaign.status = row.status === "rejected" ? "ended" : row.status;
      await tx.save(row);
      if(action==="reject"){
        await tx.findOne(Advertiser,{where:{userId:row.ownerId},lock:{mode:"pessimistic_write"}});
        if(row.campaign.creatives.some(ad=>ad.enabled)&&await tx.countBy(AdCampaign,{ownerId:row.ownerId,status:"rejected",campaign:JsonContains({creatives:[{enabled:true}]})})>=2)
          await logCase(tx,row.ownerId,row.id,row.id,"repeat","Multiple rejected ads — review advertiser account");
      }
      return {ok:true};
    });
  }

  async dashboard(u: User) {
    const isAdmin = u.role === "admin";
    const rejected=new Set(isAdmin?(await this.db.query('SELECT "ownerId" FROM ad_campaigns WHERE status=\'rejected\' AND campaign @> $1::jsonb GROUP BY "ownerId" HAVING count(*)>=2',[JSON.stringify({creatives:[{enabled:true}]})])).map((r:{ownerId:string})=>r.ownerId):[]);
    const safety=await protection(this.db.manager,u.id,isAdmin);
    const byCampaign=new Map(safety.totals.map((t:{campaign:string})=>[t.campaign,t]));
    const [now, rates, accounts, rows, preferences] = await Promise.all([adTime(this.db),
      this.getRates(), this.db.getRepository(Advertiser).find({where:isAdmin ? {} : {userId:u.id}}),
      this.db.getRepository(AdCampaign).find({where:isAdmin ? {} : {ownerId:u.id},order:{created:"DESC"}}),
      this.db.getRepository(AdPreferences).findOneBy({userId:u.id}),
    ]);
    const stats = rows.length ? await this.db.getRepository(AdImpression).createQueryBuilder("i")
      .select("i.campaignId","id").addSelect("count(*)","impressions")
      .addSelect('count(distinct i."viewerId")',"reach").addSelect("count(*) filter (where i.clicked)","clicks")
      .addSelect('count(*) filter (where i."costMicros" > 0)',"charges")
      .addSelect("count(*) filter (where i.reported)","reports")
      .addSelect('sum(i."costMicros")',"spent")
      .addSelect('sum(i."costMicros") filter (where i.seen >= :today)',"today")
      .where("i.campaignId IN (:...ids)", {ids:rows.map(r=>r.id),today:midnight(now)})
      .groupBy("i.campaignId").getRawMany() : [];
    const planMap=await plans(this.db.manager,rows,now);
    const conversions=await conversionTotals(this.db,rows.map(r=>r.id));
    const model=rows.some(r=>r.campaign.product)||preferences?.automatic?await this.learner.get(this.db,now.getTime()):undefined;
    const byId = new Map(stats.map(row => [row.id,row]));
    const accountsById=new Map(accounts.map(a=>[a.userId,a]));
    const blocked = await unavailablePromotions(this.db.manager,rows);
    return {
      predictions:preferences?.automatic?{updated:model?.updated,ready:model?.ready}:undefined,
      operations:isAdmin?operations():undefined,traffic:safety.traffic,rates:{...rates,usdCap:reachCeiling(),inrCap:reachCeiling(rates.inr||undefined)}, admin:isAdmin, account:accountsById.get(u.id) ?? null,
      signals:preferences?.automatic?preferences.signals:{},scores:preferences?.automatic?decay(preferences.scores,now.getTime()):{},
      saved:preferences?.saved??[], preferences:{automatic:preferences?.automatic??false,country:preferences?.country??"",personalized:preferences?.personalized??false,interests:preferences?.interests??[],profile:preferences?.personalized?preferences.profile:{}},
      billing:this.billing.mode,
      campaigns:rows.map(row => {
        const c=row.campaign, creative=c.creatives[0], stats=byId.get(row.id);
        const impressions=Number(stats?.impressions ?? 0), clicks=Number(stats?.clicks ?? 0);
        return {
          sensitive:!!c.reviewReasons?.length,mediaFrames:isAdmin?c.mediaFrames:undefined,
          repeatAdvertiser:isAdmin&&rejected.has(row.ownerId),
          safety:byCampaign.get(row.id),optimization:c.optimization,delivery:planMap.get(row.id),
          lowBalance:this.billing.prepaid&&(accountsById.get(row.ownerId)?.balanceMicros??0)<price(c),
          lookalikeReady:model?.audience(row.ownerId)??false,
          conversions:conversions.get(row.id)??empty,retarget:c.retarget??"all",inrRate:c.currency==="INR"?c.fx:rates.inr,
          audience:c.audience??{},asOf:now.getTime(),groupId:c.groupId??row.id,title:c.title??c.name,objective:c.objective??"Awareness",setName:c.setName??"Ad set 1",
          currency:c.currency??"USD",fx:c.fx??1,pricing:c.pricing??"manual",reference:c.reference,
          lifetime:c.lifetimeBudgetMicros ? c.lifetimeBudgetMicros/1e6:undefined,
          ads:c.creatives.map(a=>({name:a.name,assetUrl:a.asset.url,clickThroughUrl:a.clickThroughUrl,mimeType:a.asset.mimeType,
            width:a.asset.width,height:a.asset.height,durationSeconds:a.durationSeconds})),
          id:row.id, company:accountsById.get(row.ownerId)?.company, name:c.name, status:row.status,
          placement:row.placement, placements:campaignPlacements(row),
          own:row.ownerId===u.id, startsAt:c.startsAt, endsAt:c.endsAt, priority:c.priority,
          cpm:c.bidCpmMicros/1e6, daily:c.dailyBudgetMicros!/1e6, cap:c.frequencyCap?.maxImpressions ?? 0,
          countries:c.targeting.countries, keywords:c.targeting.keywords, devices:c.targeting.devices,
          format:creative.format, url:creative.clickThroughUrl, assetUrl:creative.asset.url,
          reviewReasons:isAdmin && row.status==="draft" ? c.reviewReasons : undefined,
          product:c.product, unavailable:blocked.has(row.id),
          reports:isAdmin?Number(stats?.reports??0):undefined,impressions, clicks, reach:Number(stats?.reach ?? 0), charges:Number(stats?.charges ?? 0),
          ctr:impressions ? 100*clicks/impressions : 0,
          spent:Number(stats?.spent ?? 0)/1e6, today:Number(stats?.today ?? 0)/1e6,
        };
      }),
    };
  }

  // Evaluate one owned set for a hypothetical first visit. No saved viewer profile,
  // tracking receipt or creative URL is returned to the caller.
  async simulate(u:User,raw:unknown){
    const q=parse(z.object({id:campaignId,slot:placement,context:topic.optional(),os:system,
      device:z.enum(["mobile","desktop"]),viewer:prefs}).strict(),raw);
    const row=await this.db.getRepository(AdCampaign).findOneBy({id:q.id,ownerId:u.id});
    if(!row)throw new NotFoundException();
    const c=row.campaign,t=c.targeting,now=await adTime(this.db);
    const reasons:string[]=[];
    if(c.retarget==="lookalike")reasons.push("Lookalike delivery needs a qualifying shopper profile and a trained seller audience.");
    else if(c.retarget&&c.retarget!=="all")reasons.push("Returning shoppers only. A first visit has no qualifying history.");
    if(row.status!=="active")reasons.push("Ad set is "+row.status);
    if(now.getTime()<Date.parse(c.startsAt!))reasons.push("Scheduled start is in the future");
    if(now.getTime()>=Date.parse(c.endsAt!))reasons.push("Schedule ended");
    if(!campaignPlacements(row).includes(q.slot))reasons.push("Placement not selected");
    const context=q.slot==="market"?q.context:undefined;
    const interests=q.viewer.personalized?[...q.viewer.interests]:[];
    if(context)interests.push(context);
    if(context&&!t.keywords.includes(context)&&!c.audience?.categories?.includes(context))
      reasons.push("Current marketplace topic does not match this set");
    if(t.keywords.length&&!t.keywords.some(k=>interests.includes(k)))
      reasons.push("No matching interest or marketplace topic");
    if(t.countries.length&&!t.countries.includes(q.viewer.country))reasons.push("Country does not match");
    if(t.devices.length&&!t.devices.includes(q.device))reasons.push("Device does not match");
    if(!matches(c.audience,q.viewer,interests,q.os,context))reasons.push("Check audience filters, operating system and exclusions");
    if(reasons.length)return {eligible:false,reasons};
    const [account,blocked,stats]=await Promise.all([
      this.db.getRepository(Advertiser).findOneBy({userId:u.id,status:"approved"}),
      unavailablePromotions(this.db.manager,[row]),
      this.db.getRepository(AdImpression).createQueryBuilder("i")
        .select('sum(i."costMicros")',"total")
        .addSelect('sum(i."costMicros") filter (where i.seen >= :today)',"today")
        .where("i.campaignId=:id",{id:q.id,today:midnight(now)}).getRawOne()
    ]);
    const balance=this.billing.prepaid?account?.balanceMicros??0:Infinity;
    const spent=Number(stats?.today??0),lifetimeSpent=Number(stats?.total??0);
    if(!account)reasons.push("Advertiser is not approved");
    if(blocked.size)reasons.push("Product unavailable");
    const plan=(await plans(this.db.manager,[row],now)).get(row.id);
    const offer=delivery(row,plan,.5);
    if(!offer)reasons.push(plan?.stopped?plan.note:"Budget allocation or pacing prevents delivery");
    const quote=price(offer?.row.campaign??c);
    if(balance<quote)reasons.push("Wallet balance is too low");
    if(c.dailyBudgetMicros!-spent<quote)reasons.push("Daily limit reached");
    if((c.lifetimeBudgetMicros??Infinity)-lifetimeSpent<quote)reasons.push("Lifetime limit reached");
    if(!reasons.length&&offer){
      const winner=await auction(q.slot,{id:randomUUID(),device:q.device,country:q.viewer.country||undefined},
        interests,[{...offer,balance,spent,lifetimeSpent,views:0}],now,context);
      if(!winner)reasons.push("Delivery pacing or creative eligibility prevented delivery");
    }
    return {eligible:!reasons.length,reasons};
  }

  async decision(u: User, raw: unknown,ip?:string,language?:string) {
    const { slot,device,topics,os,locale,context } = parse(z.object({
      slot:placement, context:topic.optional(), locale:z.string().max(60).optional(), os:system.optional(), device:z.enum(["desktop","mobile"]),
      topics:z.array(z.string().trim().min(1).max(48).toLowerCase()).max(8).default([]),
    }).strict(),raw);
    if(ip&&!await checkNetwork(this.db.manager,u.id,ip))return {ad:null,personalized:false,automatic:false};
    if(context&&slot!=="market")throw new BadRequestException("Context is limited to marketplace placements");
    const [now,rows,stored] = await Promise.all([adTime(this.db),
      this.db.getRepository(AdCampaign).findBy([
        {status:"active",placement:slot},
        {status:"active",campaign:JsonContains({placements:[slot]})},
      ]),
      this.db.getRepository(AdPreferences).findOneBy({userId:u.id}),
    ]);
    const personalized=stored?.personalized??false;
    const automatic=personalized&&!!stored?.automatic;
    if(stored&&automatic&&(ip||locale||language)){
      const signals=detect(ip,locale||language);
      if(Object.keys({...signals,...stored.signals}).some(k=>signals[k as keyof typeof signals]!==stored.signals[k as keyof typeof signals])){
        await this.db.getRepository(AdPreferences).update({userId:u.id,automatic:true,personalized:true},{signals});
        stored.signals=signals;
      }
    }
    const pref=effective(stored,now.getTime());
    if (!rows.length) return {ad:null,personalized,automatic};
    const [owners, totals, blocked] = await Promise.all([
      this.db.getRepository(Advertiser).findBy({userId:In([...new Set(rows.map(r=>r.ownerId))]),status:"approved"}),
      this.db.getRepository(AdImpression).createQueryBuilder("i")
        .select("i.campaignId","id").addSelect('sum(i."costMicros") filter (where i.seen >= :today)',"spent")
        .addSelect("count(*)","shown").addSelect("count(*) filter (where i.clicked)","clicks")
        .addSelect("count(*) filter (where i.reported)","reports")
        .addSelect('sum(i."costMicros")',"lifetime")
        .addSelect('count(*) filter (where i."viewerId" = :me AND i.seen >= :since)',"views")
        .addSelect('max(i.seen) filter (where i."viewerId" = :me AND i.seen >= :since)',"lastSeen")
        .where("i.campaignId IN (:...ids)",{
          ids:rows.map(r=>r.id),me:u.id,since:new Date(now.getTime()-day),today:midnight(now),
        }).groupBy("i.campaignId").getRawMany(),
      unavailablePromotions(this.db.manager,rows),
    ]);
    const stats = new Map(totals.map(s=>[s.id,s]));
    const balances = new Map(owners.map(a=>[a.userId,this.billing.prepaid ? a.balanceMicros : Infinity]));
    const interests = pref?.personalized ? [...pref.interests,...(automatic?[]:topics)] : [];
    if(context)interests.push(context);
    const [model,past,outcomes]=await Promise.all([
      automatic?this.learner.get(this.db,now.getTime()):undefined,
      automatic?history(this.db,u.id,now):Promise.resolve([]),
      conversionTotals(this.db,rows.map(r=>r.id))
    ]);
    const predicted=model?.predict(stored,past,now.getTime());
    const boosts=new Map<string,number>();
    const eligible=rows.filter(row=>{
      const signal=intent(row,past,now.getTime(),row.campaign.retarget==="lookalike"&&predicted?.similar(row.ownerId));
      if(!signal.eligible)return false;
      boosts.set(row.id,signal.boost);
      const h=pref?.learning,group=row.campaign.groupId??row.id,at=now.getTime();
      const s=stats.get(row.id);
      if(h?.hidden?.includes(group)||(h?.cooldown?.[group]??0)>at)return false;
      if(automatic&&campaignTopics(row.campaign).some(k=>(h?.muted?.[k]??0)>at))return false;
      if(automatic&&Number(s?.views)>=3&&at-s.lastSeen.getTime()<15*60000)return false;
      return !blocked.has(row.id)&&matches(row.campaign.audience,pref,interests,os,context);
    });
    const score=(row:AdCampaign)=>{
      const statsRow=stats.get(row.id);
      const views=Number(statsRow?.views??0),shown=Number(statsRow?.shown??0),clicks=Number(statsRow?.clicks??0);
      const quality=rank(row,pref,interests,now.getTime(),views,shown,clicks,Number(statsRow?.reports??0));
      const base=optimize(row,quality,outcomes.get(row.id),shown,clicks,views,boosts.get(row.id)??0);
      return predicted?.score(row,base,views)??base;
    };
    const planMap=await plans(this.db.manager,eligible,now);
    const ad = await auction(slot,{id:u.id,device,country:pref?.country || undefined},interests,eligible.flatMap(row=>{
      const offer=delivery(row,planMap.get(row.id),score(row));
      if(!offer)return [];
      return [{...offer,balance:balances.get(row.ownerId) ?? 0,spent:Number(stats.get(row.id)?.spent ?? 0),
      lifetimeSpent:Number(stats.get(row.id)?.lifetime??0), views:Number(stats.get(row.id)?.views ?? 0),
      lastSeenMs:stats.get(row.id)?.lastSeen?.getTime(),
    }];}),now,context);
    if(ad || !balances.has(u.id))return {ad,personalized,automatic};

    // Owner previews never enter the auction or receive a signed event ticket.
    const browse=slot==="market"&&!context;
    const own=(browse?rows:eligible).find(row=>{
      const c=row.campaign,t=c.targeting;
      if(row.ownerId!==u.id||row.status!=="active"||blocked.has(row.id)||!campaignPlacements(row).includes(slot)
        ||Date.parse(c.startsAt!)>now.getTime()||now.getTime()>=Date.parse(c.endsAt!))return false;
      if(browse)return true;
      return (!t.countries.length||t.countries.includes(pref?.country??""))
        && (!t.devices.length||t.devices.includes(device))
        && (!t.keywords.length||t.keywords.some(k=>interests.includes(k)))
        && (!context||t.keywords.includes(context)||c.audience?.categories?.includes(context));
    });
    const creative=own?.campaign.creatives[0];
    if(!own||!creative)return {ad:null,personalized,automatic};
    return {personalized,automatic,ad:{
      preview:true,id:"preview-"+randomUUID(),name:creative.name,format:creative.format,
      assetUrl:creative.asset.url,url:creative.clickThroughUrl,product:own.campaign.product,
      why:"This is your ad. Preview views and clicks are free and excluded from reports."
    }};
  }

  async traffic(u:User,raw:unknown){
    const {action,id}=parse(z.object({action:z.enum(["complaint","invalidate","resolve"]),id:z.string().min(1).max(256)}).strict(),raw);
    if(action!=="complaint")admin(u);
    return this.db.transaction(tx=>reviewTraffic(tx,u.id,id,action));
  }

  async event(u: User, raw: unknown,publicRequest=false) {
    const {ticket,kind,visibleMs,visiblePercent} = parse(z.object({ticket:z.string().max(256),kind:z.enum(["impression","click"]),
      visibleMs:z.number().int().nonnegative().optional(),visiblePercent:z.number().min(0).max(100).optional()}).strict(),raw);
    const {id,campaignId,creativeId,quoted,issued} = verifyTicket(u.id,ticket,kind==="click");
    if (kind==="click") {
      const clicked=await this.db.transaction(async tx=>{
        await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))",["ad:"+u.id]);
        const item=await tx.findOneBy(AdImpression,{id,viewerId:u.id,campaignId});
        if(!item||item.clicked){
          await logCase(tx,u.id,campaignId,id,kind,item?"Repeated click":"Click without verified view");
          return {affected:0,ok:!!item};
        }
        if((await tx.query("SELECT 1 FROM ad_traffic WHERE id=$1",["click:"+id])).length)return {affected:0,ok:false};
        if(await tx.countBy(AdImpression,{viewerId:u.id,clickedAt:MoreThanOrEqual(new Date(Date.now()-60000))})>=10){
          await logCase(tx,u.id,campaignId,id,kind,"Click burst");
          return {affected:0,ok:false};
        }
        const result=await tx.update(AdImpression,{id,viewerId:u.id,campaignId,clicked:false},{clicked:true,clickedAt:()=> "clock_timestamp()"});
        return {affected:result.affected,ok:!!result.affected};
      });
      if(clicked.affected){
        const row=await this.db.getRepository(AdCampaign).findOneBy({id:campaignId});
        const key=row&&campaignTopics(row.campaign)[0];
        if(key)await record(this.db,u.id,"click",key);
      }
      return {ok:clicked.ok};
    }
    return this.db.transaction(async tx=>{
      // Serialize spend per campaign, then lock the wallet shared across campaigns.
      const lock = {mode:"pessimistic_write" as const};
      const row = await tx.findOne(AdCampaign,{where:{id:campaignId},lock});
      if (!row || row.status!=="active" || row.ownerId===u.id) return {ok:false};
      const c=row.campaign;
      if (await tx.existsBy(AdImpression,{id})) return {ok:true};
      if((await tx.query("SELECT 1 FROM ad_traffic WHERE id IN ($1,$2)",["void:"+id,"impression:"+id])).length)return {ok:false};
      if(publicRequest){
        await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))",["ad:"+u.id]);
        const creative=c.creatives.find(a=>a.id===creativeId)??c.creatives[0];
        const minimum=creative.format==="video"?2000:1000;
        const age=Date.now()-issued;
        const recent=await tx.countBy(AdImpression,{viewerId:u.id,seen:MoreThanOrEqual(new Date(Date.now()-60000))});
        const reason=(visiblePercent??0)<50||(visibleMs??0)<minimum||age<minimum||(visibleMs??0)>age+100?
          "Insufficient visible time or inconsistent timing":recent>=30||
          await tx.existsBy(AdImpression,{campaignId,viewerId:u.id,seen:MoreThanOrEqual(new Date(Date.now()-2000))})?"Rapid refresh":null;
        if(reason){
          await logCase(tx,u.id,campaignId,id,kind,reason);
          return {ok:false};
        }
      }
      if ((await unavailablePromotions(tx,[row])).size) return {ok:false};
      const owner=await tx.findOne(Advertiser,{where:{userId:row.ownerId,status:"approved"},lock});
      const now=await adTime(tx);
      if (!owner || Date.parse(c.startsAt!)>now.getTime() || Date.parse(c.endsAt!)<=now.getTime()) return {ok:false};
      if (c.frequencyCap && await tx.countBy(AdImpression,{
        campaignId,viewerId:u.id,seen:MoreThanOrEqual(new Date(now.getTime()-day)),
      })>=c.frequencyCap.maxImpressions) return {ok:false};
      // The campaign row stays locked through the insert. Concurrent displays on
      // different devices therefore agree on one first view, even across days.
      const root=c.groupId??campaignId;
      const siblings=await tx.find(AdCampaign,{select:{id:true},where:{ownerId:row.ownerId,campaign:JsonContains({groupId:root})}});
      const reached=await tx.existsBy(AdImpression,{campaignId:In([root,...siblings.map(s=>s.id)]),viewerId:u.id});
      if(creativeId&&!c.creatives.some(ad=>ad.id===creativeId&&ad.enabled))return {ok:false};
      if(quoted!==undefined&&(!Number.isSafeInteger(quoted)||quoted<1||quoted>price(c)))return {ok:false};
      const cost=reached ? 0 : quoted??price(c);
      const plan=(await plans(tx,[row],now)).get(campaignId);
      if(plan&&(plan.stopped||cost>plan.available||plan.fraction!==undefined&&plan.today>plan.cap*plan.fraction))return {ok:false};
      if (cost>0) {
        if (c.lifetimeBudgetMicros && Number(await tx.sum(AdImpression,"costMicros",{campaignId})??0)+cost>c.lifetimeBudgetMicros) return {ok:false};
        if (this.billing.prepaid && owner.balanceMicros<cost) return {ok:false};
        const spent=await tx.sum(AdImpression,"costMicros",{campaignId,seen:MoreThanOrEqual(midnight(now))});
        if (Number(spent ?? 0)+cost>c.dailyBudgetMicros!) return {ok:false};
      }
      const listingId=c.product&&await tx.findOne(AdPreferences,{where:{userId:u.id,personalized:true,automatic:true},lock:{mode:"pessimistic_read"}})?c.product.id:null;
      await tx.insert(AdImpression,{id,campaignId,viewerId:u.id,seen:now,prepaid:!!this.billing.prepaid,costMicros:cost,listingId,creativeId:creativeId??null});
      if (cost>0 && this.billing.prepaid) await tx.decrement(Advertiser,{userId:owner.userId},"balanceMicros",cost);
      return {ok:true};
    });
  }
}
