import type { P2PAd } from "../lib/p2p-types";
import { offer } from "./p2pMoney";

export const slots = {
  "all-chats": "All chats",
  announcements: "Community Announcements",
  market: "P2P Market",
};
export type Slot = keyof typeof slots;
export type Product = { id:string; photoId:string; title:string; price:number; from:boolean };
export type Promotion = { product:Product; reason?:never } | { product?:never; reason:string };
export type ServedAd = ({preview:true;ticket?:never}|{preview?:false;ticket:string}) & { why?:string; topic?:string; id:string; name:string; format:"display"|"video"; assetUrl:string; url:string; product?:Product };
export type MarketPromotion = { product:Product; click:()=>void };
export type SponsoredProps = { context?:string; currentProduct?:string; slot:Slot; onPromotion?:(promotion:MarketPromotion|null)=>void };

// The market card continues the same visit as the interstitial. Reuse its click
// ticket so scrolling, filtering and dismissing the modal cannot bill a second view.
const pendingClicks=new Map<string,Promise<unknown>>();
export function viewTimer(video:boolean,accept:(proof:{visibleMs:number;visiblePercent:number})=>void){
  let start:number|undefined,last=0,minimum=100,done=false;
  return (percent:number,now=Date.now())=>{
    if(done)return;
    if(!Number.isFinite(percent)||percent<50||now-last>550||now<last){start=undefined;minimum=100;}
    if(!Number.isFinite(percent)||percent<50)return;
    start??=now;last=now;minimum=Math.min(minimum,percent);
    if(now-start>=(video?2000:1000)){
      done=true;
      accept({visibleMs:Math.floor(now-start),visiblePercent:Math.floor(minimum)});
    }
  };
}

export function recordAdView(api:RequestApi, ad:ServedAd, onPromotion?:SponsoredProps["onPromotion"],proof?:{visibleMs:number;visiblePercent:number}) {
  if(ad.preview||!ad.ticket)return ()=>{};
  const ticket = ad.ticket;
  const confirmed = advertising(api,"events",{kind:"impression",ticket,...proof}).catch(()=>null);
  receipts.set(ad,{confirmed,at:Date.now(),interacted:false});
  let clicked = false;
  const click = () => {
    if (clicked) return;
    clicked = true;
    const receipt=receipts.get(ad);if(receipt)receipt.interacted=true;
    const sent=confirmed.then(result => result?.ok && advertising(api,"events",{kind:"click",ticket})).catch(()=>{});
    const listing=ad.product?.id;
    if(listing){
      pendingClicks.set(listing,sent);
      void sent.finally(()=>{if(pendingClicks.get(listing)===sent)pendingClicks.delete(listing);});
    }
  };
  if (ad.product) onPromotion?.({product:ad.product,click});
  return click;
}

// Only move a matching live result. Never insert a missing or changed product
// into filtered results or override a sort explicitly chosen by the buyer.
export function marketResults<T extends P2PAd>(items:T[], promo:MarketPromotion|null, promoteFirst=true) {
  if (!promo) return {items, sponsoredId:null};
  const p = promo.product;
  const index = items.findIndex(item => item.id===p.id);
  const match = items[index];
  const current = match && promotionFor(match,match.merchantId).product;
  if (!current || current.photoId!==p.photoId || current.title!==p.title || current.price!==p.price || current.from!==p.from)
    return {items, sponsoredId:null};
  const ordered = promoteFirst && index>0 ? [match,...items.slice(0,index),...items.slice(index+1)] : items;
  return {items:ordered, sponsoredId:p.id};
}

export function promotionFor(ad:P2PAd|undefined, seller:string):Promotion {
  if (!ad || ad.merchantId!==seller || ad.side!=="sell") return {reason:"Choose one of your own products to promote."};
  if (!ad.online || ad.pendingReason) return {reason:"Publish this product before promoting it."};
  const plans=ad.plans?.length ? ad.plans.map(p=>p.id) : [""];
  const prices=plans.map(id=>offer(ad,id)).filter(p=>p.available).map(p=>p.price);
  if (!prices.length) return {reason:"Restock this product before promoting it."};
  const image=ad.image ?? ad.images?.[0];
  if (!image || !/^image\/(jpeg|png|webp|gif)$/.test(image.mime))
    return {reason:"Add a cover photo in Edit listing to promote this product."};
  return {product:{id:ad.id,photoId:image.id,title:ad.product,price:Math.min(...prices),from:prices.length>1}};
}
const amount=(p:Product)=>"₹"+p.price.toLocaleString("en-IN",{maximumFractionDigits:2});
export const productPrice=(p:Product)=>(p.from?"From ":"")+amount(p);
export function adDetails(ad:ServedAd) {
  const host = ad.product ? "" : new URL(ad.url).hostname;
  return {
    title: ad.product?.title ?? ad.name,
    detail: ad.product ? productPrice(ad.product) : host,
    action: ad.product ? "View product" : "Visit website",
  };
}
export function chatAdText(ad:ServedAd) {
  const {title,detail,action}=adDetails(ad);
  return {
    headline: ad.product ? title : detail,
    message: ad.product ? `Available on P2P Market ${ad.product.from ? "from" : "for"} ${amount(ad.product)}.` : title,
    action,
  };
}
export const chatAdInfo = "This is a paid ad. Your messages and contacts are never used to choose ads.";
export const productPath=(p:Product)=>"/p2p/trade/"+encodeURIComponent(p.id);
export const photoPath=(id:string)=>"/api/files/"+encodeURIComponent(id);
export type RequestApi = (path:string, init?:RequestInit)=>Promise<Response>;
export type Action = "dashboard"|"feed"|"feedback"|"simulate"|"choice"|"activity"|"audiences"|"rates"|"account"|"preferences"|"bids"|"change"|"checkout"|"decision"|"events"|"traffic";
export type Fields = Record<string,unknown>;
export type Manage = (action:Action, data:Fields)=>Promise<string>;

// Native DOM actions can only call the ad API. Never send a session token into a WebView.
export async function advertising(api:RequestApi, action:Action, data:Fields) {
  if (!["dashboard","feed","feedback","simulate","choice","activity","audiences","rates","account","preferences","bids","change","checkout","decision","events","traffic"].includes(action))
    throw new Error("Unknown advertising action");
  const get = action==="dashboard";
  const res=await api("/api/v1/advertising"+(get?"":"/"+action),get ? {cache:"no-store"} : {
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data),
  });
  const result=await res.json().catch(()=>null);
  if (!res.ok || !result) throw new Error(result?.error ?? "Could not reach the advertising service");
  return result;
}

// A device keeps only the latest broad market topics. Never send text typed in chat or search.
let recent:{user:string; until:number; topics:string[]}|undefined;
let optedInUser:string|undefined;
let scoringUser:string|undefined;
let pending:ReturnType<typeof setTimeout>|undefined;
export function marketInterest(user:string, query:string,api?:RequestApi,kind:"search"|"category"|"view"|"dwell10"|"dwell30"="search",listing?:string) {
  if(kind==="search"&&pending)clearTimeout(pending);
  if(user!==optedInUser)return;
  const topics = marketTopics(query);
  if(kind==="view"&&listing&&api&&user===scoringUser){
    void Promise.resolve(pendingClicks.get(listing)).then(()=>{
      if(user===scoringUser)return advertising(api,"activity",{kind:"productView",listing});
    }).catch(()=>{});
  }
  if(kind.startsWith("dwell")&&user!==scoringUser)return;
  if(api&&user===scoringUser&&topics.length){
    const send=()=>{
      if(user===scoringUser)void advertising(api,"activity",{kind,topic:topics[0],listing}).catch(()=>{});
    };
    if(kind==="search")pending=setTimeout(send,850);
    else send();
    return;
  }
  if (topics.length) recent={user,until:Date.now()+30*60*1000,topics};
}

export const catalog={
  "mobile accessories":/\b(phone cases?|screen protectors?|chargers?|power\s*banks?|charging cables?|mobile accessories)\b/,
  "gaming":/\b(gaming|games?|xbox|playstation|nintendo|steam deck|ps[45])\b/,
  "music":/\b(spotify|music|audio|guitars?|pianos?|instruments?)\b/,
  "entertainment":/\b(entertainment|netflix|prime\s+video|streaming|disney|hotstar|movies?|cinema)\b/,
  "electronics":/\b(phones?|smartphones?|mobiles?|iphones?\d*|samsung|l[ae]p\s*tops?|macbooks?|computers?|desktops?(?!\s+wallpaper)|tablets?|electronics?|headphones?|earbuds?|speakers?|smart\s*watch(?:es)?|televisions?|tv|cameras?)\b/,
  "jewellery":/\b(jewell?ery|earrings?|necklaces?|bracelets?|bangles?)\b/,
  "fashion":/\b(fashion|shoes?|clothing|sneakers?|shirts?|jeans|dresses|dress|sarees?|handbags?|jackets?)\b/,
  "beauty":/\b(beauty|cosmetics|makeup|skin\s*care|shampoo|perfume|lipstick|personal care)\b/,
  "home and furniture":/\b(furniture|sofas?|chairs?|tables?|mattresses?|home decor|beds?)\b/,
  "automobiles":/\b(automobiles?|cars?|motorcycles?|scooters?|automotive|tyres?)\b/,
  "food and groceries":/\b(food|grocer(y|ies)|vegetables?|fruits?|snacks?|coffee|rice|chocolate)\b/,
  "sports":/\b(sports?|cricket|football|tennis|badminton|basketball|bicycles?|dumbbells?)\b/,
  "travel":/\b(travel|hotels?|flights?|luggage|suitcases?|holidays?|tours?)\b/,
  "education":/\b(education|courses?|tutorials?|tuition|classes|training)\b/,
  "software":/\b(software|subscriptions?|ai tools|antivirus|microsoft 365|cloud storage|saas)\b/,
  "books":/\b(books?|novels?|ebooks?|comics?|textbooks?)\b/,
  "business services":/\b(business services|accounting|printing|consulting|graphic design|web design)\b/,
  "toys":/\b(toys?|dolls?|puzzles?|lego|building blocks)\b/,
  "pet supplies":/\b(pet supplies|pets?|dog food|cat food|leashes?|petcare)\b/,
  "appliances":/\b(appliances?|refrigerators?|fridges?|washing machines?|microwaves?|air conditioners?|dishwashers?)\b/
} as const;
export type Topic=keyof typeof catalog;
export function marketTopics(query:string):Topic[]{
  const text=query.normalize("NFKC").toLowerCase().replace(/[-_]+/g," ");
  if(/\b(medical|therapy|religion|religious|politics|political|pregnancy|diagnosis|sexual|diabetes|depression|cancer)\b/.test(text))return [];
  const hits=(Object.keys(catalog) as Topic[]).filter(k=>catalog[k].test(text));
  if(hits.includes("pet supplies"))return ["pet supplies"];
  if(hits.includes("electronics")&&/\bl[ae]p\s*tops?\b/.test(text))return ["electronics",...hits.filter(k=>k!=="electronics")];
  return hits;
}
// undefined opens normal delivery. Empty string hides ads on unrecognized filters.
export function marketContext(search:string,selection:string){
  const q=search.trim();
  if(q)return marketTopics(q)[0]??"";
  return selection==="All"?undefined:marketTopics(selection)[0]??"";
}
export function resetInterests() { if(pending)clearTimeout(pending);scoringUser=undefined;recent=undefined; optedInUser=undefined; }
export function browserOS(agent:string){
  if(/android/i.test(agent))return "android";
  if(/iphone|ipad|ipod/i.test(agent))return "ios";
  if(/windows/i.test(agent))return "windows";
  if(/cros/i.test(agent))return "chromeos";
  if(/macintosh/i.test(agent))return "macos";
  if(/linux/i.test(agent))return "linux";
  return "other";
}
export async function requestAd(api:RequestApi,user:string,slot:Slot,device:"desktop"|"mobile",os=browserOS(typeof navigator==="undefined"?"":navigator.userAgent??""),context?:string):Promise<ServedAd|null> {
  const topics=recent?.user===user && recent.until>Date.now() ? recent.topics : [];
  const locale=typeof navigator!=="undefined"&&navigator.language?navigator.language:
    typeof navigator==="undefined"?undefined:Intl.DateTimeFormat().resolvedOptions().locale;
  const {ad,personalized,automatic}=await advertising(api,"decision",{slot,device,topics,os,context:slot==="market"?context:undefined,locale:locale?.split("-")[0]});
  scoringUser=automatic?user:undefined;
  if(personalized) optedInUser=user;
  else resetInterests();
  if(ad?.product){
    const p=ad.product;
    if(ad.format!=="display" || !/^[\w-]{1,40}$/.test(p.id) || !/^[\w-]{1,40}$/.test(p.photoId) ||
        ad.url!=="bizmsg://p2p/trade/"+p.id || ad.assetUrl!==photoPath(p.photoId) ||
        !Number.isFinite(p.price) || p.price<=0) return null;
    return ad;
  }
  if (!ad || !ad.url?.startsWith("https://") || !ad.assetUrl?.startsWith("https://")) return null;
  return ad;
}

export type Point={lat:number;lng:number};
export type Profile={state?:string;city?:string;language?:string;age?:number;gender?:string;categories?:string[];location?:Point};
export type Audience={states?:string[];cities?:string[];languages?:string[];categories?:string[];minAge?:number;maxAge?:number;gender?:string;os?:string;
  area?:Point & {km:number};excludeCountries?:string[];excludeCities?:string[];excludeInterests?:string[]};
export type Filters={countries:string[];keywords:string[];device:string;audience:Audience};
export type Saved={name:string;filters:Filters};
export type Creative={name:string;assetUrl:string;clickThroughUrl:string;mimeType:string;width:number;height:number;durationSeconds?:number};
export type Rates={inr:number;benchmark:number;usdCap?:number;inrCap?:number};
export type Editor={source:Campaign;mode:"edit"|"copy"|"set"};
export const segments={lookalike:"Lookalike · new shoppers similar to buyers",all:"All eligible shoppers",viewers:"Product viewers · 7 days",clickers:"Product ad clickers · 14 days",cart:"Abandoned carts · 1 hour to 30 days",contacts:"Shop enquiries · 30 days",buyers:"Previous customers · 30 days"};
export type Optimization={autoBid:boolean;creative:boolean;timing:boolean;protect:boolean;pool?:number;goal:string;target?:number};
export type Campaign = { sensitive?:boolean;mediaFrames?:number;repeatAdvertiser?:boolean; safety?:{blocked:string;adjusted:string;complaints:string}; optimization?:Optimization;lowBalance?:boolean;
  delivery?:{cap:number;available:number;pool?:number;poolSpent?:number;stopped:boolean;note:string;goal:string;fraction?:number;creative:Record<string,number>};
  lookalikeReady?:boolean;reports?:number;retarget?:keyof typeof segments;inrRate?:number;
  conversions?:{views:number;carts:number;checkouts:number;leads:number;purchases:number;direct:number;revenue:number};
  audience:Audience; asOf?:number; groupId:string;title:string;objective:string;setName:string;ads:Creative[];
  currency:"USD"|"INR";fx:number;lifetime?:number;reference?:number;pricing:"manual"|"benchmark"|"metaReach";
  product?:Product; unavailable?:boolean; reviewReasons?:string[];
  id:string; name:string; company:string; placement:Slot; placements?:Slot[]; own:boolean; status:string; startsAt:string; endsAt:string;
  priority:number; cpm:number; daily:number; cap:number; today:number; spent:number; clicks:number; impressions:number; charges?:number;
  ctr:number; reach:number; keywords:string[]; devices:string[]; countries:string[]; format:string; url:string; assetUrl:string;
};
type Investigation={id:string;viewer:string;campaign:string;amount:string};
export type Dashboard = {
  operations?:{started:string;routes:{route:string;requests:number;errors:number;limited:number;slow:number;maxMs:number;lastWarning:string|null}[]};
  traffic?:{invalid:string;rejected:string;pending:string;cases:(Investigation&{kind:string;state:string;reason:string;at:string;reviewer?:string;receipt?:string})[];
    views:(Investigation&{seen:string;clicked:boolean})[]};
  predictions?:{ready:boolean;updated:number};
  rates:Rates; admin:boolean; account:{company:string;status:string;balanceMicros:number}|null;
  campaigns:Campaign[];
  billing:"statement"|"stripe"|"unavailable";
  saved:Saved[];
  signals:{country?:string;state?:string;city?:string;language?:string};scores:Record<string,number>;
  preferences:{automatic:boolean;profile:Profile;country:string;personalized:boolean;interests:string[]};
};
export const placementNames=(c:Campaign)=>(c.placements??[c.placement]).map(slot=>slots[slot]).join(", ");
export function performanceStats(c:Campaign){
  const m=c.conversions;
  if(!m)return {};
  const spend=c.spent*(c.inrRate??0);
  return {
    "Product views":m.views,"Cart additions":m.carts,"Checkouts":m.checkouts,"Enquiries":m.leads,
    "Purchases":m.purchases,"Click purchases":m.direct,"View purchases":m.purchases-m.direct,
    "Revenue INR":m.revenue.toFixed(2),"Cost per purchase USD":m.purchases?(c.spent/m.purchases).toFixed(5):"—",
    "Click conversion %":c.clicks?(100*m.direct/c.clicks).toFixed(2):"—",
    "ROAS":spend>0?(m.revenue/spend).toFixed(2):"—"
  };
}
export function report(rows:Campaign[]) {
  const csv=(v:unknown)=>{
    let text=String(v);
    if (/^[\s]*[=+@-]/.test(text)) text="'"+text;
    return '"'+text.replace(/"/g,'""')+'"';
  };
  const headers=Object.keys(performanceStats(rows.find(c=>c.conversions)??{} as Campaign));
  return [["Campaign","Advertiser","Placements","Status","USD per 1,000 unique viewers","Impressions","Unique reach","Charged views","Clicks","CTR %","Spend USD",...headers],
    ...rows.map(c=>[c.name,c.company,placementNames(c),statusLabel(c),c.cpm,c.impressions,c.reach,c.charges ?? c.impressions,c.clicks,c.ctr.toFixed(2),c.spent.toFixed(6).replace(/0$/, ""),...headers.map(k=>Object.entries(performanceStats(c)).find(([key])=>key===k)?.[1]??"")])]
    .map(row=>row.map(csv).join(",")).join("\r\n");
}
export function statusLabel(c:Campaign) {
  if (c.status==="rejected" || c.status==="ended") return c.status;
  if (Date.parse(c.endsAt)<=(c.asOf??Date.now())) return "expired";
  if (c.status==="draft") return "pending review";
  if (c.status==="active" && Date.parse(c.startsAt)>(c.asOf??Date.now())) return "scheduled";
  return c.status;
}

export const feedChanges=new Set<()=>void>();
export const overlays=new Set<()=>void>();
let covering=0;
export const covered=()=>covering>0;
export function coverListings(){
  covering++;overlays.forEach(update=>update());
  return ()=>{covering--;overlays.forEach(update=>update());};
}
const receipts=new WeakMap<ServedAd,{confirmed:Promise<{ok?:boolean}|null>;at:number;interacted:boolean}>();
export const controls={privateMedia:"Report private media or missing consent",report:"Report ad",interested:"Interested",negative:"Not interested",hide:"Hide this ad",similar:"Show similar products",why:"Why this ad?",reset:"Reset recommendations"};
export type Control=keyof typeof controls;
export async function feedback(api:RequestApi,ad:ServedAd,action:Control|"skip"){
  const r=receipts.get(ad);
  if(ad.preview)return false;
  if((action==="report"||action==="privateMedia")&&ad.ticket){
    if(r){r.interacted=true;await r.confirmed;}
    return !!(await advertising(api,"feedback",{ticket:ad.ticket,action:"report",privateMedia:action==="privateMedia"})).ok;
  }
  if(!r)return false;
  if(action==="skip"&&(r.interacted||Date.now()-r.at>2500))return false;
  r.interacted=true;
  if(action==="why")return true;
  if(!(await r.confirmed)?.ok)return false;
  const result=await advertising(api,"feedback",{ticket:ad.ticket,action});
  if(action==="reset"&&result.ok)recent=undefined;
  if(result.ok&&action!=="skip")feedChanges.forEach(fn=>fn());
  return result.ok;
}
export type Feed={peers?:string[];next?:string[];trending:string[];scores?:Record<string,number>;recent?:string[];purchased?:string[];muted?:string[]};
export const lists=["For you","Shoppers also bought","Buy next","Similar","Recently viewed","Often bought","Trending","Discover","All"] as const;
export type ListName=typeof lists[number];
export function arrange<T extends {id:string;product:string;category?:string}>(items:T[],feed:Feed,mode:ListName,similar?:string,sort=true){
  if(mode==="All")return items;
  const recent=feed.recent??[],purchased=feed.purchased??[],scores=feed.scores??{};
  const related=similar??Object.keys(scores).sort((a,b)=>scores[b]-scores[a])[0];
  const rows=items.map(a=>{
    const tags=marketTopics((a.category??"")+" "+a.product);
    const score=Math.max(0,...tags.map(k=>scores[k]??0));
    const viewed=recent.indexOf(a.id),trending=feed.trending.indexOf(a.id);
    const bought=purchased.findIndex(k=>tags.some(t=>t===k));
    const muted=tags.some(t=>feed.muted?.includes(t));
    const match=tags.some(t=>t===related);
    const peer=feed.peers?.indexOf(a.id)??-1,next=feed.next?.indexOf(a.id)??-1;
    return {a,score,viewed,trending,bought,muted,match,peer,next};
  }).filter(r=>{
    if(mode==="Recently viewed")return r.viewed>=0;
    if(mode==="Trending")return r.trending>=0;
    if(r.muted)return false;
    if(mode==="Shoppers also bought")return r.peer>=0;
    if(mode==="Buy next")return r.next>=0;
    if(mode==="Often bought")return r.bought>=0;
    if(mode==="Similar")return r.match;
    if(mode==="Discover")return !r.score&&r.viewed<0;
    return true;
  });
  if(sort){
    const priority=(r:typeof rows[number])=>mode==="Recently viewed"?-r.viewed:mode==="Often bought"?-r.bought:
      mode==="Shoppers also bought"?-r.peer:mode==="Buy next"?-r.next:
      mode==="Trending"?-r.trending:r.score+(r.trending>=0?0.25:0)+(mode==="For you"?
        (r.peer>=0?4/(1+r.peer):0)+(r.next>=0?6/(1+r.next):0):0);
    rows.sort((a,b)=>priority(b)-priority(a));
    if(mode==="For you")for(let i=4;i<rows.length;i+=5){
      const j=rows.findIndex((r,n)=>n>=i&&!r.score&&r.viewed<0&&r.peer<0&&r.next<0);
      if(j<0)break;
      if(j>i)rows.splice(i,0,...rows.splice(j,1));
    }
  }
  return rows.map(r=>r.a);
}
