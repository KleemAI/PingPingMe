"use dom";

import { useCallback, useEffect, useRef, useState } from "react";
import { placementNames, report, statusLabel, type Editor,type Action, type Campaign, type Dashboard, type Fields, type Manage, type Promotion } from "./advertising";

import TargetingTest from "./TargetingTest";
import CampaignBuilder, { Icon, ProductPreview, type Navigate, type GetPhoto } from "./CampaignBuilder";
import {performanceStats,segments} from "./advertising";
import {audienceSummary,draft,profile,ProfileFields} from "./AudienceFields";
import { adsCss } from "./adsCss";

interface Props {
  focusCampaign?:string;
  privacy?:boolean;
  locate?:()=>Promise<string>;
  example?:boolean;
  promotion?:Promotion;
  go:Navigate;
  photo?:GetPhoto;
  dark?:boolean;
  manage:Manage;
  openUrl:(url:string)=>Promise<void>;
  exportReport:(csv:string)=>Promise<void>;
  // Keep native global declarations out of the Next.js TypeScript program.
  dom?:{style:{flex:number}};
}
const dollars=(n:number)=>"$"+n.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:6});
function rupees(usd:number,fx:number){
  // Round once to paise from the stored USD micros and the rate in paise.
  const paise=Math.round(Math.round(usd*1e6)*Math.round(fx*100)/1e6);
  return "₹"+(paise/100).toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2});
}
const words=(s:string)=>s.split(",").map(v=>v.trim()).filter(Boolean);
export default function AdsManager({focusCampaign,privacy,locate,example,manage,openUrl,exportReport,promotion,go,photo,dark}:Props){
  const [data,setData]=useState<Dashboard|null>(null);
  const focused=useRef<HTMLElement>(null);
  const loaded=!!data;
  useEffect(()=>{
    if(loaded && focusCampaign) focused.current?.scrollIntoView({block:"start"});
  },[loaded,focusCampaign]);
  const [busy,setBusy]=useState(false);
  const [note,setNote]=useState({text:"",error:false});
  const [panel,setPanel]=useState<"campaigns"|"new"|"settings"|"review">(privacy?"settings":example?"new":"campaigns");
  const [editor,setEditor]=useState<Editor>();
  const [inr,setInr]=useState("");
  const [benchmark,setBenchmark]=useState("");
  const [credit,setCredit]=useState("25");
  const [personal,setPersonal]=useState(()=>draft());
  const [prefs,setPrefs]=useState({country:"",interests:"",personalized:false,automatic:false});
  const [locating,setLocating]=useState(false);
  async function usePosition(){
    setLocating(true);
    try{
      let lat:string,lng:string;
      if(locate){
        const result=await locate();
        if(!result)throw new Error();
        [lat,lng]=JSON.parse(result);
      }else{
        const pos=await new Promise<GeolocationPosition>((resolve,reject)=>navigator.geolocation.getCurrentPosition(resolve,reject,{timeout:15000}));
        lat=pos.coords.latitude.toFixed(2);lng=pos.coords.longitude.toFixed(2);
      }
      setPersonal(old=>({...old,lat,lng}));
      setNote({text:"Approximate position filled. Save preferences to use it.",error:false});
    }catch{setNote({text:"Location unavailable. You can enter your city manually.",error:true});}
    finally{setLocating(false);}
  }
  const [voidId,setVoidId]=useState("");
  const [priorities,setPriorities]=useState<Record<string,string>>({});
  const [revealed,reveal]=useState("");
  const [preview,setPreview]=useState("");
  const notice=useRef<HTMLDivElement>(null);
  const working=useRef(false);
  const request=useRef({manage,openUrl,go,promotion});
  useEffect(()=>{request.current={manage,openUrl,go,promotion};},[manage,openUrl,go,promotion]);
  const run=useCallback(async(action:Action="dashboard",body:Fields={},message="")=>{
    if(working.current)return;
    working.current=true;setBusy(true);setNote({text:"",error:false});
    try {
      if(action==="dashboard"&&request.current.promotion?.product) action="account";
      if(action!=="dashboard"){
        const result=JSON.parse(await request.current.manage(action,body));
        if(result.error)throw new Error(result.error);
        if(action==="checkout"){await request.current.openUrl(result.url);return;}
        if(action==="bids"){
          message=result.status==="paused"?"Saved. Resume the set when ready.":result.status==="draft"?"Submitted for admin review. Delivery and charges are on hold.":
            Date.parse(result.startsAt)>Date.now()?"Your ad is scheduled.":"Your ad is active.";
          setPanel("campaigns");
          if(request.current.promotion) {await request.current.go("campaigns");return;}
        }
      }
      const d=JSON.parse(await request.current.manage("dashboard",{}));
      if(d.error)throw new Error(d.error);
      reveal("");setData(d);setInr(String(d.rates.inr));setBenchmark(String(d.rates.benchmark));
      setPersonal(draft({},d.preferences.profile));
      setPrefs({automatic:d.preferences.automatic,country:d.preferences.country,personalized:d.preferences.personalized,interests:d.preferences.interests.join(", ")});
      setNote({text:message,error:false});
    }catch(error){setNote({text:error instanceof Error?error.message:"Unable to reach Ads Manager",error:true});}
    finally{working.current=false;setBusy(false);}
  },[]);
  useEffect(()=>{
    const initialLoad=setTimeout(()=>void run(),0);
    return ()=>clearTimeout(initialLoad);
  },[run]);
  const change=(c:Campaign,action:string)=>run("change",{id:c.id,action,...(action==="approve"?{priority:Number(priorities[c.id]??50)}:{})},"Campaign updated");
  useEffect(()=>{
    if(note.text) notice.current?.scrollIntoView({behavior:"smooth",block:"center"});
  },[note]);
  const disabled=data?.account?.status==="rejected";
  const pending=data?.campaigns.filter(c=>statusLabel(c)==="pending review")??[];
  const groups=new Map<string,Campaign[]>();
  for(const c of data?.campaigns??[]){
    const sets=groups.get(c.groupId)??[];
    if(c.id===c.groupId) sets.unshift(c); else sets.push(c);
    groups.set(c.groupId,sets);
  }
  const rows=panel==="review"?pending:Array.from(groups.values()).flat();
  const openEditor=(source:Campaign,mode:Editor["mode"])=>{setEditor({source,mode});setPanel("new");window.scrollTo(0,0);};
  const builder=!disabled && (panel==="new" || (panel==="campaigns" && !!promotion?.product));
  const reviewing=panel==="review";
  const totals=rows.reduce((t,c)=>({views:t.views+c.impressions,clicks:t.clicks+c.clicks,spent:t.spent+c.spent}),{views:0,clicks:0,spent:0});
  const stat=(label:string,value:string|number)=><div><small>{label}</small><strong>{value}</strong></div>;
  const dashboard=()=>promotion?go("campaigns"):setPanel("campaigns");
  return <div className={"za"+(photo?" embedded":"")+(dark?" night":"")}><style>{adsCss}</style>
    <div className="stack">
      <header className="row apart">
        <div className="row"><span className="brandIcon"><Icon name="chart"/></span>
          <div>{!photo&&<h1>Ads Manager</h1>}<small>{data?.admin?"Administrator":data?.account?.company||"Advertiser"}</small></div></div>
        <div className="row"><button className="refresh" aria-label="Refresh" disabled={busy} onClick={()=>run()}><Icon name="refresh"/><span>Refresh</span></button>
          {data&&!disabled&&!builder&&<button className="primary" onClick={()=>{setEditor(undefined);setPanel("new");}}>+ New campaign</button>}</div>
      </header>
      {data&&<nav aria-label="Ads Manager">
        <button aria-pressed={panel==="campaigns"&&!builder} onClick={dashboard}>Campaigns</button>
        {builder&&<button aria-pressed="true">{promotion?"Promote product":editor?.mode==="edit"?"Edit ad set":editor?.mode==="set"?"Add ad set":"New campaign"}</button>}
        {data.admin&&<button aria-pressed={reviewing} onClick={()=>setPanel("review")}>Review ({pending.length})</button>}
        <button aria-pressed={panel==="settings"} onClick={()=>setPanel("settings")}>{data.admin?"Preferences & pricing":"Ad preferences"}</button>
      </nav>}
      {note.text&&<div ref={notice} className="notice" role={note.error?"alert":"status"}>{note.text}</div>}
      {!data&&!note.error&&<p>Loading campaigns…</p>}
      {data&&<>
      {panel==="campaigns"&&promotion?.reason&&<div className="box stack"><p role="alert">{promotion.reason}</p>
        <div><button onClick={()=>go("products")}>My Products</button></div></div>}
      {builder&&<CampaignBuilder example={example&&!editor} key={promotion?.product?.photoId||"external"}
        editor={promotion?undefined:editor} rates={data.rates} saved={data.saved} onSaved={saved=>setData(d=>d?{...d,saved}:d)} manage={manage} product={promotion?.product??editor?.source.product} photo={photo} go={go} busy={busy}
        cancel={()=>promotion?go("products"):setPanel("campaigns")}
        submit={body=>run("bids",body)}/>}
      {panel==="settings"&&data.admin&&<section className="box stack">
        <h2>Campaign pricing</h2>
        <p>Enter the USD cost per 1,000 people reached and the exchange rate. Zero disables that option. Saved campaigns keep their rates until edited.</p>
        <div className="pair">
          <label>Reference cost per 1,000 people (USD)<input type="number" min={0} step="0.01" value={benchmark} onChange={e=>setBenchmark(e.target.value)}/></label>
          <label>INR per USD<input type="number" min={0} step="0.01" value={inr} onChange={e=>setInr(e.target.value)}/></label>
        </div>
        <div><button disabled={busy||!inr||!benchmark} onClick={()=>run("rates",{benchmark:+benchmark,inr:+inr},"Pricing updated")}>Save pricing</button></div>
      </section>}
      {panel==="settings"&&<section className="box stack">
        <h2>Ads you see</h2>
        <label>Country code (optional)<input placeholder="IN" maxLength={2} value={prefs.country}
          onChange={e=>setPrefs({...prefs,country:e.target.value.toUpperCase()})}/></label>
        <label className="row"><input type="checkbox" checked={prefs.personalized}
          onChange={e=>setPrefs({...prefs,personalized:e.target.checked})}/>Use my optional details, interests and recent market topics</label>
        {prefs.personalized&&<>
          <label className="row">Views, time on screen, ad interactions, cart additions and purchases help sort products. We measure ad results and show follow-up offers using product activity, checkouts and shop enquiries. Message content is excluded. Recently viewed keeps up to 20 listing IDs. <input type="checkbox" checked={prefs.automatic}
            onChange={e=>setPrefs({...prefs,automatic:e.target.checked})}/>Automatically match ads to my marketplace activity</label>
          <p>Use approximate IP location, device language and broad categories from searches, views, browsing and completed purchases. No private messages or raw search text are saved for ads. Scores fade and expire after 30 days without activity.</p>
          {prefs.automatic&&<div className="box stack">
            <strong>Automatic preferences</strong>
            <p>{[data.signals.city,data.signals.state,data.signals.country,data.signals.language].filter(Boolean).join(" · ")||"Save to enable detection. Local connections may have no city."}</p>
            <p>{data.predictions?.ready?"Shopping patterns available":"Learning from recent activity. Standard recommendations remain available."}</p>
            <p>Interest scores · {Object.entries(data.scores).map(([key,value])=>key+" "+value).join(", ")||"No activity yet"}</p>
            <div><button disabled={busy||!data.preferences.automatic} onClick={()=>run("activity",{kind:"clear"},"Marketplace scores cleared")}>Clear advertising activity</button></div>
            <small>Clearing reloads saved settings. New activity can build scores again. Switch off automatic matching and save to stop.</small>
            <small>This product includes GeoLite2 data created by MaxMind, available from https://www.maxmind.com.</small>
          </div>}
          <p>Optional profile details override detected values. Use your current location once or enter a city manually.</p>
          <div className="row">
            <button disabled={locating||busy} onClick={usePosition}>{locating?"Locating…":"Use my location once"}</button>
            <button disabled={locating} onClick={()=>setPersonal({...personal,lat:"",lng:""})}>Remove coordinates</button>
          </div>
        </>}
        {prefs.personalized&&<ProfileFields value={personal} set={setPersonal}/>}
        {prefs.personalized&&<label>Interests<input value={prefs.interests} placeholder="entertainment, music"
          onChange={e=>setPrefs({...prefs,interests:e.target.value})}/></label>}
        <p>With automatic matching off, recent topics stay on this device for 30 minutes. We compare shopping patterns across opted-in customers for recommendations and similar audiences. Private messages are excluded. Saving with personalization off clears your optional details and interests. Country remains a separate preference.</p>
        <div><button className="primary" disabled={busy||locating} onClick={()=>run("preferences",{...prefs,profile:prefs.personalized?profile(personal):{},interests:words(prefs.interests)},"Preferences saved")}>Save preferences</button></div>
      </section>}
      {panel==="campaigns"&&disabled&&<p role="alert">Advertising is disabled for this account.</p>}
      {panel==="campaigns"&&data.account?.status==="approved"&&!promotion&&<section className="box account stack">
        <h2>{data.account.company}</h2>
        <p>You pay only for the first view by each account per campaign. All views count toward impressions.</p>
        {data.billing==="statement"?<p>USD statements · No automatic card payments.</p>:
        <><div className="row apart"><strong>Balance {dollars(data.account!.balanceMicros/1e6)}</strong>
          {data.billing==="stripe"?<div className="row"><label>USD credit<input style={{width:105}} type="number" min={5} max={10000} value={credit} onChange={e=>setCredit(e.target.value)}/></label>
            <button disabled={busy} onClick={()=>run("checkout",{cents:Math.round(Number(credit)*100)})}>Add credit</button></div>:<p>Stripe is not configured.</p>}</div>
          <p>Refresh after checkout. Delivery requires a funded balance.</p></>}
      </section>}
      {((panel==="campaigns"&&!promotion)||reviewing)&&<>
        {!reviewing&&!!rows.length&&<section className="overview" aria-label="Campaign totals">
          {stat("Active ad sets",rows.filter(c=>statusLabel(c)==="active"&&!c.unavailable).length)}
          {stat("Impressions",totals.views.toLocaleString())}
          {stat("Clicks",totals.clicks.toLocaleString())}
          {stat("Total spend",dollars(totals.spent))}
        </section>}
        {data.admin&&data.operations&&<details className="box stack">
          <summary>Ad service health</summary>
          <small>This server since {new Date(data.operations.started).toLocaleString()} · Refresh for current counts</small>
          {data.operations.routes.map(r=><div key={r.route}>
            <strong>{r.route} · {r.requests} requests</strong>
            <p>{r.errors} failed · {r.slow} slow · {r.limited} rate limited · Longest {r.maxMs} ms</p>
            {r.lastWarning&&<small>Last warning {new Date(r.lastWarning).toLocaleString()}</small>}
          </div>)}
        </details>}
        {data.admin&&data.traffic&&<details className="box stack">
          <summary>Traffic review · {data.traffic.pending} pending</summary>
          <p>{totals.views} valid views · {data.traffic.invalid} invalid views · {totals.clicks} valid clicks · {data.traffic.rejected} rejected clicks</p>
          <p>{pending.length} ads awaiting review. Shared networks alone do not establish fraud.</p>
          {data.traffic.cases.map(item=><div key={item.id} className="stack">
            <strong>{item.reason} · {item.state}</strong>
            <small>{new Date(item.at).toLocaleString()} · Account {item.viewer} · {data.campaigns.find(c=>c.id===item.campaign)?.name??item.campaign} {item.receipt} {item.reviewer&&" · Reviewed by "+item.reviewer} {Number(item.amount)>0&&" · USD "+Number(item.amount)/1e6}</small>
            {item.state==="pending"&&<button disabled={busy} onClick={()=>run("traffic",{action:"resolve",id:item.id},"Review closed.")}>Close after review</button>}
          </div>)}
          <details><summary>Latest 100 verified views · spending corrections</summary>
            {data.traffic.views.map(view=><div key={view.id} className="stack">
              <strong>{data.campaigns.find(c=>c.id===view.campaign)?.name} · USD {Number(view.amount)/1e6} {view.clicked?"· Clicked":""}</strong>
              <small>{new Date(view.seen).toLocaleString()} · Account {view.viewer} · {view.id}</small>
              {voidId===view.id?<div className="row">
                <button disabled={busy} onClick={()=>{setVoidId("");void run("traffic",{action:"invalidate",id:view.id},"View removed and spend corrected.");}}>Confirm invalid view and reverse charge</button>
                <button onClick={()=>setVoidId("")}>Cancel</button>
              </div>:<button onClick={()=>setVoidId(view.id)}>Review for reversal</button>}
            </div>)}
          </details>
        </details>}
        <div className="row apart"><h2>{reviewing?"Ads awaiting review":data.admin?"All campaigns":"My campaigns"}</h2>
          <div className="row">
            {!reviewing&&!disabled&&<button onClick={()=>go("products")}><Icon name="announcements"/> Promote product</button>}
            {!!rows.length&&<button onClick={()=>exportReport(report(rows))}>Export CSV</button>}
          </div>
        </div>
        {!rows.length&&<div className="box empty"><Icon name={reviewing?"check":"announcements"}/>
          <h2>{reviewing?"No campaigns awaiting review":"No campaigns yet"}</h2>
          {!reviewing&&<p>Promote a product from your shop or create a new campaign with an image or video.</p>}</div>}
        {rows.map((c,index)=>{
          const root=groups.get(c.groupId)?.[0]??c;
          const status=statusLabel(c);
          const sensitive=c.sensitive||c.status==="rejected"||(c.status==="draft"&&c.sensitive===undefined);
          return <article key={c.id} ref={focusCampaign===c.id?focused:undefined} className="box stack">
            {c.safety&&Number(c.safety.blocked)>0&&<small>Traffic protection · {c.safety.blocked} invalid events excluded · USD {Number(c.safety.adjusted)/1e6} reversed</small>}
            {c.own&&!reviewing&&(Number(c.safety?.complaints)>0?<small>Spending review pending</small>:<button disabled={busy} onClick={()=>run("traffic",{action:"complaint",id:c.id},"Spending review requested.")}>Request spending review</button>)}
            {(reviewing||rows[index-1]?.groupId!==c.groupId)&&<div className="row apart">
              <div><small>Campaign · {root.objective}</small><h2>{root.title}</h2></div>
              {root.own&&!reviewing&&<div className="row">
                <button disabled={busy} onClick={()=>openEditor(root,"set")}>+ Ad set</button>
                <button disabled={busy} onClick={()=>run("change",{id:root.id,action:"duplicate"},"Campaign copied. Each new ad set needs admin approval.")}>Duplicate campaign</button>
              </div>}
            </div>}
            <div className="row apart">
              <div className="row">
                <span className="slotIcon"><Icon name={c.placement}/></span>
                <div><small>{c.company} · {placementNames(c)}</small><h2>{c.setName}</h2><p>{c.ads.map(a=>a.name).join(" · ")}</p></div>
              </div>
              <span className="tag" data-status={status}>{status}</span>
            </div>
            {c.retarget==="lookalike"&&<p>{c.lookalikeReady?"Lookalike audience ready":"Waiting for enough recent buyers to build a lookalike audience"}</p>}
            {!!c.reports&&<p role="alert">Viewer reports · {c.reports}</p>}{c.unavailable&&<p role="alert">Product unavailable or changed. Delivery is on hold. Check the listing in My Products.</p>}
            {data.admin&&c.repeatAdvertiser&&<strong role="alert">Advertiser flagged · Multiple rejected ads</strong>}
            {data.admin&&c.mediaFrames!==undefined&&<small>Local media scan · {c.mediaFrames} {c.mediaFrames===1?"frame":"frames"} checked</small>}
            {status==="pending review"&&<div className="reviewNote">
              {data.admin&&c.reviewReasons?.length?<><strong>Why this ad was flagged</strong>
                <ul>{c.reviewReasons.map(reason=><li key={reason}>{reason}</li>)}</ul></>:
                data.admin?"Standard review. Verify permission to publish, personal or intimate content, violence, destination and schedule before approval.":"Waiting for admin review. No impressions or charges until approval."}
            </div>}
            {!reviewing&&<div className="stats">{stat("Impressions",c.impressions.toLocaleString())}{stat("Unique reach",c.reach.toLocaleString())}
              {stat("Charged views",(c.charges ?? c.impressions).toLocaleString())}{stat("Clicks",c.clicks.toLocaleString())}
              {stat("CTR",c.ctr.toFixed(2)+"%")}{stat("Spend",c.currency==="INR"&&c.fx>0?rupees(c.spent,c.fx):dollars(c.spent))}</div>}
            {!reviewing&&c.product&&c.conversions&&<details className="box stack">
              <summary>Conversion report · {c.conversions.purchases} purchases · ₹{c.conversions.revenue.toLocaleString("en-IN")}</summary>
              <p>{segments[c.retarget??"all"]} · {c.objective}</p>
              <div className="stats">{Object.entries(performanceStats(c)).map(([label,value])=><div key={label}>{stat(label,String(value))}</div>)}</div>
              <p>Opted-in marketplace activity only. Last click within 7 days takes priority over a view within 24 hours. Purchases count after completion. Click conversion uses click-attributed purchases divided by clicks.</p>
              <p>{c.inrRate?"ROAS uses ₹"+c.inrRate+" per USD.":"Set an INR exchange rate to see ROAS."} A dash indicates missing data or a zero denominator.</p>
            </details>}
            {!reviewing&&c.lowBalance&&<p role="alert">Wallet below the full bid. Delivery stops when the balance cannot cover the selected bid.</p>}
            {!reviewing&&c.delivery&&<section className="box stack">
              <strong>{c.delivery.stopped?"Automatic hold":"Delivery plan"} · {c.delivery.goal.toUpperCase()}</strong>
              <p role={c.delivery.stopped?"alert":undefined}>{c.delivery.note}</p>
              <p>Today’s allocation {dollars(c.delivery.cap/1e6)} · Remaining {dollars(c.delivery.available/1e6)}</p>
              {!!c.delivery.pool&&<p>Campaign total today {dollars((c.delivery.poolSpent??0)/1e6)} of {dollars(c.delivery.pool/1e6)}</p>}
              {c.optimization?.autoBid&&<p>Automatic bids up to {dollars(c.cpm)} per 1,000 unique viewers</p>}
              {c.optimization?.timing&&<p>{c.delivery.fraction===undefined?"Even pacing until 200 impressions":Math.round(c.delivery.fraction*100)+"% of today's allocation open so far"}</p>}
              {c.optimization?.creative&&<p>Creative weights in ad order · {Object.values(c.delivery.creative).join(" / ")}</p>}
            </section>}
            {!reviewing&&c.charges!=null&&c.charges>c.reach&&<p>These totals include repeat views billed before the switch to unique viewer pricing.</p>}
            <div>
              <div className="row apart"><strong>{dollars(c.today)} of {dollars(c.daily)} today</strong><small>{c.optimization?.autoBid?"Max ":""}{dollars(c.cpm)} per 1,000 unique viewers · Priority {c.priority}</small></div>
              {c.lifetime!=null&&<p>Lifetime spend {dollars(c.spent)} of {dollars(c.lifetime)}</p>}
              {c.currency==="INR"&&<p>{rupees(c.today,c.fx)} of {rupees(c.daily,c.fx)} today · ₹{c.fx} per USD</p>}
              <progress aria-label="Daily budget used" value={c.today} max={c.daily}/>
              <p>{new Date(c.startsAt).toLocaleString()} – {new Date(c.endsAt).toLocaleString()}</p>
              {audienceSummary(c.audience)&&<p>{audienceSummary(c.audience)}</p>}
              <p>{c.countries.join(", ")||"All countries"} · {c.keywords.join(", ")||"All interests"} · {c.devices.join(", ")||"All devices"} · {c.cap?c.cap+" per user in 24h":"Unlimited repeats"}</p>
            </div>
            <div className="row actions">
              {c.own&&!reviewing&&<>
                {c.status==="paused"&&<button disabled={busy} onClick={()=>openEditor(c,"edit")}>Edit set</button>}
                <button disabled={busy} onClick={()=>openEditor(c,"copy")}>Copy to new campaign</button>
              </>}
              <button onClick={()=>{reveal("");setPreview(preview===c.id?"":c.id);}}>{preview===c.id?"Hide preview":c.own?"Advertiser preview":"View creative"}</button>
              {data.admin&&status==="pending review"&&<>
                <label className="row">Priority<input type="number" min={0} max={1000} style={{width:90}} value={priorities[c.id]??"50"}
                  onChange={e=>setPriorities({...priorities,[c.id]:e.target.value})}/></label>
                <button disabled={busy||c.unavailable} className="primary" onClick={()=>change(c,"approve")}>Approve</button>
                <button disabled={busy} className="negative" onClick={()=>change(c,"reject")}>Reject</button></>}
              {c.status==="active"&&status!=="expired"&&<button disabled={busy} onClick={()=>change(c,"pause")}>Pause</button>}
              {status==="paused"&&<button disabled={busy||c.unavailable} onClick={()=>change(c,"resume")}>Resume</button>}
              {["paused","active","scheduled","pending review"].includes(status)&&<button className="negative" disabled={busy} onClick={()=>setPreview("end-"+c.id)}>End</button>}
            </div>
            {c.own&&!reviewing&&<TargetingTest campaign={c} manage={manage}/>}
            {preview==="end-"+c.id&&<div className="row"><p>This permanently ends delivery.</p>
              <button disabled={busy} className="negative" onClick={()=>change(c,"end")}>Confirm end</button><button onClick={()=>setPreview("")}>Cancel</button></div>}
            {preview===c.id&&c.own&&<p role="status">Advertiser preview · No charges. Views and clicks are excluded from reports.</p>}
            {preview===c.id&&sensitive&&revealed!==c.id&&<div className="reviewNote">
              <strong>Potentially sensitive media hidden</strong>
              <p>Check the review reason before opening. External media may contact its host.</p>
              {data.admin&&<button onClick={()=>reveal(c.id)}>Reveal for inspection</button>}
            </div>}
            {preview===c.id&&(!sensitive||(data.admin&&revealed===c.id))&&(c.product?<ProductPreview product={c.product} photo={photo} go={go}/>:
              c.ads.map((ad,i)=><div key={i} className="stack"><strong>{ad.name}</strong>{ad.mimeType.startsWith("video/")?<video controls playsInline className="preview" src={ad.assetUrl}/>:<img className="preview" alt={ad.name} referrerPolicy="no-referrer" src={ad.assetUrl}/>}
                <p>{ad.clickThroughUrl}</p><div><button onClick={()=>openUrl(ad.clickThroughUrl)}>Open destination</button></div></div>))}
          </article>;
        })}
      </>}
    </>}
  </div></div>;
}
