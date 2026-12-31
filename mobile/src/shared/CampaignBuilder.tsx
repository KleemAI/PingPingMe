import { useEffect, useRef, useState } from "react";
import {segments} from "./advertising";
import {AudienceFields,filters,fromFilters,draft} from "./AudienceFields";
import type {Saved,Manage} from "./advertising";
import { photoPath, productPath, productPrice, slots, type Editor,type Creative,type Rates,type Fields, type Product, type Slot } from "./advertising";

export type GetPhoto = (id:string)=>Promise<string>;
export type Navigate = (target:string)=>Promise<void>;

const dateInput=(ms:number)=>{
  const d=new Date(ms);
  return new Date(ms-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
};

const paths={
  "all-chats":"M21 11a8 8 0 0 1-8 8H9l-6 3 1.5-6A8 8 0 0 1 11 3h2a8 8 0 0 1 8 8ZM8 9h8M8 13h5",
  announcements:"M3 9h5l12-5v15L8 14H3zM8 9v5l2 6H6l-2-6",
  market:"M3 9l2-6h14l2 6a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0ZM5 12v9h14v-9M10 21v-6h4v6",
  chart:"M3 3v18h18M8 16v-5m5 5V5m5 11V9",
  refresh:"M20 4v6h-6M4 20v-6h6M20 10a8 8 0 0 0-15-3M4 14a8 8 0 0 0 15 3",
  link:"M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2m3 6a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2",
  check:"m5 12 4 4 10-10",
};
export function Icon({name}:{name:keyof typeof paths}){
  return <svg aria-hidden width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]}/></svg>;
}

type PreviewProps={product:Product;photo?:GetPhoto;go:Navigate};
type Size={width:number;height:number};
export function ProductPreview({product,photo,go,onReady}:{onReady?:(size:Size|null)=>void}&PreviewProps){
  const [src,setSrc]=useState<string>();
  const [failed,setFailed]=useState(false);
  const [attempt,retry]=useState(0);
  const get=useRef(photo);
  useEffect(()=>{get.current=photo;},[photo]);
  useEffect(()=>{
    let active=true;
    const load=async()=>{
      try{
        const url=get.current ? await get.current(product.photoId) : photoPath(product.photoId);
        if(active && url)setSrc(url);
        else if(active)setFailed(true);
      }catch{if(active)setFailed(true);}
    };
    void load();
    return ()=>{active=false;};
  },[product.photoId,attempt]);
  return <section className="box stack product">
    <div className="row apart"><h2>Ad preview</h2><span className="tag">Sponsored</span></div>
    <div className="cover">
      {failed?<div className="stack"><p role="alert">The cover photo could not load.</p>
        <button type="button" onClick={()=>{setFailed(false);setSrc(undefined);retry(n=>n+1);}}>Retry photo</button></div>
        :src?<img src={src} alt={product.title} onError={()=>{setFailed(true);onReady?.(null);}}
          onLoad={e=>onReady?.({width:e.currentTarget.naturalWidth,height:e.currentTarget.naturalHeight})}/>
        :<p>Loading cover photo…</p>}
    </div>
    <div><h2>{product.title}</h2><strong className="price">{productPrice(product)}</strong></div>
    <div className="destination"><Icon name="link"/><div><small>Destination · P2P checkout</small>
      <button className="textLink" type="button" title={productPath(product)} onClick={()=>go(product.id)}>View product →</button></div></div>
  </section>;
}

function initialForm(){
  return {name:"",assetUrl:"",clickThroughUrl:"",mimeType:"image/jpeg",
    bidCpm:"",dailyBudget:"",startsAt:dateInput(Date.now()),endsAt:dateInput(Date.now()+7*86400000),
    maxPerDay:"0"};
}
const spots:Slot[]=["market","all-chats","announcements"];
const details={market:"Full screen on open","all-chats":"Chat list and chat banners",announcements:"Announcement banner"};
type Props={saved:Saved[];manage:Manage;onSaved:(s:Saved[])=>void;example?:boolean;editor?:Editor;rates:Rates;product?:Product;photo?:GetPhoto;go:Navigate;busy:boolean;cancel:()=>void;submit:(body:Fields)=>void};

export default function CampaignBuilder({saved,manage,onSaved,example,editor,rates,product,photo,go,busy,cancel,submit}:Props){
  const src=editor?.source;
  const demo=example && rates.inr===85 && rates.benchmark===10;
  const [aud,setAud]=useState(()=>src?fromFilters({countries:src.countries,keywords:src.keywords,device:src.devices[0]??"all",audience:src.audience}):draft());
  const editing=editor?.mode==="edit";
  const linked=editor?.mode==="set" || (editing&&src?.groupId!==src?.id);
  const first=src?.ads[0];
  const [title,setTitle]=useState(((src?.title??product?.title??"")+(editor?.mode==="copy"?" copy":"")).slice(0,90));
  const [retarget,setRetarget]=useState<string>(src?.retarget??"all");
  const [objective,setObjective]=useState(src?.objective??(product?"Sales":"Awareness"));
  const [setName,setSetName]=useState(editor?.mode==="set"?"":src?.setName??"Ad set 1");
  const [extras,setExtras]=useState<Creative[]>(src?.ads.slice(1)??[]);
  const [currency,setCurrency]=useState(src?.currency??(demo?"INR":"USD"));
  const fx=currency==="INR"?rates.inr:1;
  const symbol=currency==="INR"?"₹":"$";
  const options=src?.optimization;
  const [enabled,enable]=useState(!!options);
  const [autoBid,setAutoBid]=useState(options?.autoBid??false);
  const [protect,setProtect]=useState(options?.protect??false);
  const [timing,setTiming]=useState(options?.timing??false);
  const [creative,setCreative]=useState(options?.creative??false);
  const [pool,setPool]=useState(String(options?.pool??""));
  const [goal,setGoal]=useState(options?.goal??"objective");
  const [target,setTarget]=useState(String(options?.target??""));
  const [lifetime,setLifetime]=useState(src?.lifetime?(src.lifetime*src.fx).toFixed(2):"");
  const [f,set]=useState(()=>src&&first?{...initialForm(),name:first.name,assetUrl:first.assetUrl,clickThroughUrl:first.clickThroughUrl,
    mimeType:first.mimeType,bidCpm:src.pricing==="benchmark"&&!rates.benchmark?"":String(src.reference??src.cpm),dailyBudget:(src.daily*src.fx).toFixed(2),
    ...(editing?{startsAt:dateInput(Date.parse(src.startsAt)),endsAt:dateInput(Date.parse(src.endsAt))}:{}),
    maxPerDay:String(src.cap)}:demo?{...initialForm(),bidCpm:"850",dailyBudget:"500"}:initialForm());
  const [placements,setPlacements]=useState<Slot[]>(()=>src?.placements??[product?"market":"all-chats"]);
  const allSelected=placements.length===spots.length;
  const [mediaRights,setMediaRights]=useState("");
  const [media,setMedia]=useState(product?"":first?.assetUrl??"");
  const [error,setError]=useState("");
  const [size,setSize]=useState<(Size & {durationSeconds?:number})|null>(null);
  const [cover,setCover]=useState<Size|null>(null);
  const video=f.mimeType.startsWith("video/");
  const ready=product ? cover : size;
  const changeMedia=()=>{setSize(null);setMedia("");setError("");};
  const mediaError=()=>{changeMedia();setError(`Could not load this ${video?"video":"image"}. Open the link in your phone browser. It should show the file directly without signing in. Check the media type or try a different host.`);};
  const updateMedia=(value:string)=>{
    changeMedia();
    const assetUrl=value.trim();
    const ext=assetUrl.split(/[?#]/)[0].split(".").pop()?.toLowerCase();
    const types:Record<string,string>={jpg:"image/jpeg",jpeg:"image/jpeg",png:"image/png",webp:"image/webp",gif:"image/gif",mp4:"video/mp4",webm:"video/webm"};
    set({...f,assetUrl,mimeType:ext&&Object.hasOwn(types,ext)?types[ext]:f.mimeType});
  };
  const [pricing,setPricing]=useState<"metaReach"|"manual"|"benchmark">(src?.pricing==="benchmark"&&!rates.benchmark?"manual":src?.pricing??(rates.benchmark&&!demo?"benchmark":"metaReach"));
  const meta=pricing!=="manual";
  const bid=pricing==="benchmark"?rates.benchmark:+f.bidCpm;
  const ceiling=currency==="INR"?rates.inrCap:rates.usdCap;
  const requested=fx?Math.floor(Math.round(bid*100)*(meta?600:1000)/Math.round(fx*100)):0;
  const viewerMicros=Math.min(requested,ceiling??Infinity);
  const estimate=viewerMicros>0 && +f.dailyBudget>0 ? Math.floor(Math.floor(Math.round(Math.min(+f.dailyBudget,+lifetime||Infinity)*100)*1e6/Math.round(fx*100))/viewerMicros):0;
  const field=(key:keyof typeof f,title:string,type="text",placeholder="",required=true)=>(
    <label>{title}<input type={type} value={f[key]} placeholder={placeholder} required={required}
      min={type==="number"?(key==="maxPerDay"?0:0.01):undefined}
      max={key==="maxPerDay"?10000:key==="bidCpm"?999.99:key==="dailyBudget"?100000:undefined}
      step={type==="number"?(key==="maxPerDay"?1:0.01):undefined}
      onChange={e=>{if(key==="assetUrl")updateMedia(e.target.value);else set({...f,[key]:e.target.value});}}/></label>);
  return <form className="builder" onSubmit={e=>{
    e.preventDefault();
    if(!ready || busy || !placements.length)return;
    const {name,assetUrl,clickThroughUrl,mimeType, ...delivery}=f;
    submit({mediaRights,...delivery,...ready,placements,title,objective,setName,currency,fx,extras,
      optimization:enabled?{autoBid,protect,timing,creative:!product&&creative,goal,
        pool:!linked&&pool?Number(pool):undefined,target:["cpa","roas"].includes(goal)?Number(target):undefined}:undefined,
      editId:editing?src?.id:undefined,groupId:editor?.mode==="set"?src?.groupId:undefined,
      lifetime:lifetime?+lifetime:undefined,
      ...(product?{productId:product.id,photoId:product.photoId,retarget}:{name,assetUrl,clickThroughUrl,mimeType}),
      startsAt:new Date(f.startsAt).toISOString(),endsAt:new Date(f.endsAt).toISOString(),
      pricing,bidCpm:bid,dailyBudget:+f.dailyBudget,maxPerDay:+f.maxPerDay,
      ...filters(aud)});
  }}>
    <div className="stack editor">
      <div className="row apart"><h2>{editing?"Edit paused ad set":linked?"Add ad set":product?"Promote product":"New campaign"}</h2>
        <button type="button" className="textLink" onClick={cancel} disabled={busy}>Cancel</button></div>
      <section className="box stack">
        <label>Campaign name<input required disabled={linked} minLength={2} maxLength={90} value={title} onChange={e=>setTitle(e.target.value)}/></label>
        <div className="pair">
          <label>Objective<select disabled={linked} value={objective} onChange={e=>setObjective(e.target.value)}>
            {["Awareness","Traffic","Engagement","Leads","Messages","Sales","App promotion"].map(o=><option key={o}>{o}</option>)}
          </select></label>
          <label>Ad set name<input required maxLength={80} value={setName} onChange={e=>setSetName(e.target.value)}/></label>
        </div>
        <p>Your objective adjusts delivery ranking. Billing stays based on unique reach. Sales and enquiries are measured for marketplace products.</p>
      </section>
      {!product&&<section className="box stack">
        <div className="row apart"><h2>Ad content</h2><button className="textLink" type="button" onClick={()=>go("products")}>Promote a product →</button></div>
        {field("name","Ad name","text","Summer offer")}
        <div className="pair">
          <label>Media type<select value={f.mimeType} onChange={e=>{changeMedia();set({...f,mimeType:e.target.value});}}>
            {["image/jpeg","image/png","image/webp","image/gif","video/mp4","video/webm"].map(m=><option key={m}>{m}</option>)}</select></label>
          {field("assetUrl","Media URL","url","https://…")}
        </div>
        {field("clickThroughUrl","Destination URL","url","https://…")}
        <p>Use a direct HTTPS image or video link. A page or sharing link won’t work.</p>
        <div className="row"><button type="button" disabled={!f.assetUrl.startsWith("https://")||!!size} onClick={()=>setMedia(f.assetUrl)}>Preview media</button>
          {process.env.NODE_ENV==="development"&&<button type="button" onClick={()=>{
            const url="https://placehold.co/800x600.png";
            updateMedia(url);setMedia(url);
          }}>Use test image</button>}
        </div>
        {error&&<p role="alert">{error}</p>}
        {media&&(video?<video controls playsInline className="preview" src={media} onError={mediaError}
          onLoadedMetadata={e=>setSize({width:e.currentTarget.videoWidth,height:e.currentTarget.videoHeight,durationSeconds:Math.ceil(e.currentTarget.duration)})}/>:
          <img className="preview" alt="Ad preview" referrerPolicy="no-referrer" src={media} onError={mediaError}
            onLoad={e=>setSize({width:e.currentTarget.naturalWidth,height:e.currentTarget.naturalHeight})}/>)}
        {extras.map((ad,i)=><div className="row apart" key={i}><span>{ad.name}</span>
          <button type="button" onClick={()=>setExtras(extras.filter((_,j)=>j!==i))}>Remove</button></div>)}
        {size&&extras.length<9&&<button type="button" disabled={f.name.trim().length<2||!f.clickThroughUrl.startsWith("https://")}
          onClick={()=>{setExtras([...extras,{...size,name:f.name,assetUrl:f.assetUrl,clickThroughUrl:f.clickThroughUrl,mimeType:f.mimeType}]);
            changeMedia();set({...f,name:"",assetUrl:""});}}>Keep this ad and add another</button>}
        <p>{size?size.width+" × "+size.height+" · Preview ready":"Preview your media before submitting. Videos can be up to 60 seconds."}</p>
      </section>}
      <section className="box stack">
        <div>
          <h2 id="za-placement">Where should your ad appear?</h2>
          <div className="row apart">
            <p id="za-placement-count" aria-live="polite">Choose one or more · {placements.length} of {spots.length} selected</p>
            <button type="button" className="textLink" onClick={()=>setPlacements(allSelected?[]:spots)}>
              {allSelected?"Clear all":"Select all"}
            </button>
          </div>
        </div>
        <div className="spots" role="group" aria-labelledby="za-placement" aria-describedby="za-placement-count">
          {spots.map(slot=><label key={slot} data-selected={placements.includes(slot)}>
            <Icon name={slot}/><span>{slots[slot]}<small>{slot==="market" && product ? "Full screen + sponsored listing" : details[slot]}</small></span>
            <input type="checkbox" aria-label={slots[slot]} checked={placements.includes(slot)}
              onChange={()=>setPlacements(current=>current.includes(slot)?current.filter(s=>s!==slot):[...current,slot])}/>
          </label>)}
        </div>
        {!placements.length?<p role="alert">Select at least one placement to publish your ad.</p>:
          placements.length>1&&<p>All selected placements share one daily budget and frequency limit.</p>}
      </section>
      <section className="box stack">
        <h2>Budget & schedule</h2>
        {demo&&<p>Example values are prefilled. Delivery and charges can begin only after admin approval.</p>}
        <label>Budget currency<select value={currency} onChange={e=>{setCurrency(e.target.value==="INR"?"INR":"USD");setPricing("manual");setLifetime("");setPool("");setTarget("");set({...f,bidCpm:"",dailyBudget:""});}}>
          <option>USD</option><option disabled={!rates.inr} value="INR">INR{!rates.inr?" (admin rate required)":""}</option>
        </select></label>
        {currency==="INR"&&<p>USD settlement at ₹{fx} per $1. The rate is locked when saved. Charges round down to whole USD micros.</p>}
        <label>Pricing<select value={pricing} onChange={e=>{
          setPricing(e.target.value as typeof pricing);
          set({...f,bidCpm:""});
        }}>
          {!!rates.benchmark&&currency==="USD"&&<option value="benchmark">Platform reference rate</option>}
          <option value="metaReach">Custom reference rate</option>
          <option value="manual">Set a manual bid</option>
        </select></label>
        {pricing==="metaReach"&&<p>Enter a reference cost in {currency} for reaching 1,000 people. Check the calculated bid below before submitting.</p>}
        <div className="pair">{field("dailyBudget","Daily budget ("+currency+")","number","20.00")}{pricing==="benchmark"?<p>Platform reference per 1,000 people reached · ${rates.benchmark}</p>:field("bidCpm",meta?"Reference cost per 1,000 people reached ("+currency+")":"Bid per 1,000 unique viewers ("+currency+")","number","5.00")}</div>
        <section className="box stack">
          <label className="row"><input type="checkbox" checked={enabled} onChange={e=>enable(e.target.checked)}/>Optimize delivery</label>
          {enabled&&<>
            <label>Performance goal<select value={goal} onChange={e=>{setGoal(e.target.value);setTarget("");}}>
              <option value="objective">Campaign objective</option>
              <option value="reach">Maximize reach</option><option value="clicks">Maximize clicks</option>
              {product&&<><option value="leads">Maximize enquiries</option><option value="sales">Maximize purchases</option>
                <option value="cpa">Target cost per purchase</option><option value="roas" disabled={!rates.inr}>Target ROAS</option></>}
            </select></label>
            {["cpa","roas"].includes(goal)&&<label>{goal==="cpa"?"Cost per purchase ("+currency+")":"Return multiple (4 means 4×)"}<input type="number" min="0.01" max="100000" step="0.01" required value={target} onChange={e=>setTarget(e.target.value)}/></label>}
            <label className="row"><input type="checkbox" checked={autoBid} onChange={e=>setAutoBid(e.target.checked)}/>Automatic bids up to the displayed rate</label>
            {autoBid&&<p>The displayed maximum bid is your limit. Bids adjust with relevance and past results. Targets are estimates.</p>}
            {!linked?<><label>Shared daily campaign limit ({currency}, optional)<input type="number" step="0.01" min="0.01" max="100000" value={pool} onChange={e=>setPool(e.target.value)}/></label>
              <p>Entering a limit distributes it across active ad sets by performance. Each set keeps its own hard limits. Leave blank for separate budgets.</p></>:<p>The first ad set controls any shared daily limit.</p>}
            {!product&&<label className="row"><input type="checkbox" checked={creative} onChange={e=>setCreative(e.target.checked)}/>Favor higher click rates while testing every creative</label>}
            <label className="row"><input type="checkbox" checked={timing} onChange={e=>setTiming(e.target.checked)}/>Pace spending toward stronger hours</label>
            <label className="row"><input type="checkbox" checked={protect} onChange={e=>setProtect(e.target.checked)}/>Hold delivery for poor results</label>
            {protect&&<p>After 500 impressions with spend in 30 days, stop for no results or less than half the CPA or ROAS goal performance. Reach has no performance hold. Pause and edit to override.</p>}
            <small>Performance uses 30 days of data. Daily budgets reset at midnight UTC.</small>
          </>}
        </section>
        <label>Lifetime limit per set ({currency}, optional)<input type="number" min="0.01" max="100000" step="0.01" value={lifetime} onChange={e=>setLifetime(e.target.value)}/></label>
        {requested>viewerMicros&&<p>The platform price limit applies to this bid.</p>}
        {bid>0&&!viewerMicros&&<p role="alert">Increase your bid or check the exchange rate.</p>}
        {viewerMicros>0&&<strong aria-live="polite">{enabled&&autoBid?"Maximum bid":"Your bid"} · ${(viewerMicros/1000).toFixed(3)} USD per 1,000 unique viewers.</strong>}
        <p>You pay once per account for this campaign across all placements. Repeat views and clicks are free.</p>
        {estimate>0&&!enabled&&<div className="estimate" aria-live="polite">Your initial budget covers up to <strong>{estimate.toLocaleString()} new {estimate===1?"viewer":"viewers"}</strong> at this bid.</div>}
        <div className="pair">{field("startsAt","Start (local time)","datetime-local")}{field("endsAt","End (local time)","datetime-local")}</div>
      </section>
      <details className="box">
        <summary>Audience & frequency <small>{aud.countries||"All countries"} · {aud.cities||"All cities"} · {aud.device==="all"?"All devices":aud.device}</small></summary>
        {product&&<>
          <label>Shopper audience<select value={retarget} onChange={e=>setRetarget(e.target.value)}>
            {Object.entries(segments).map(([id,label])=><option value={id} key={id}>{label}</option>)}
          </select></label>
          {retarget==="lookalike"&&<p>Reach new shoppers with similar interests to your buyers. Delivery waits for 20 consenting buyers in 30 days and at least five buyers in a shared category. Existing customers from this period are excluded.</p>}
          <p>Activity-based audiences require automatic matching. We exclude buyers of this product for 30 days. Other filters still apply. Audience estimates exclude these activity rules.</p>
        </>}
        <AudienceFields value={aud} set={setAud} saved={saved} manage={manage} onSaved={onSaved}/>
        <div className="pair">
          {field("maxPerDay","Per user in 24h (0 = unlimited)","number")}
        </div>
      </details>
      <label>Permission to publish all photos and videos
        <select required value={mediaRights} onChange={e=>setMediaRights(e.target.value)}>
          <option value="">Choose one</option>
          <option value="product">I have publishing rights and no identifiable people appear</option>
          <option value="consent">I have publishing rights and everyone shown gave permission</option>
          <option value="uncertain">Permission is missing or uncertain</option>
        </select>
      </label>
      <div className="row apart submit"><p>Every ad requires admin approval. Do not submit private media without permission.</p>
        <button type="submit" className="primary" disabled={busy||!ready||!placements.length||!viewerMicros}>{busy?"Submitting…":editing?"Submit changes for review":"Submit for admin review"}</button></div>
    </div>
    <aside className="stack">
      {product&&<ProductPreview key={product.photoId} product={product} photo={photo} go={go} onReady={setCover}/>}
      <section className="box stack summary">
        <h2>Campaign summary</h2>
        <div className="row apart"><small>Placements</small><strong className="placementList">
          {placements.length?placements.map(slot=><span key={slot}>{slots[slot]}</span>):"None selected"}
        </strong></div>
        <div className="row apart"><small>Daily limit</small><strong>{+f.dailyBudget>0?symbol+Number(f.dailyBudget).toFixed(2):"Set a budget"}</strong></div>
        <p>{product?"Your cover photo and checkout link come from My Products. ":""}Your daily budget resets at midnight UTC. You never pay again for an account already reached by this campaign.</p>
      </section>
    </aside>
  </form>;
}
