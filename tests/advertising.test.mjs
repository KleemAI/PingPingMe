import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const moduleUrl = (file, dependency) => {
  const source = readFileSync(new URL("../mobile/src/shared/"+file+".ts", import.meta.url), "utf8");
  const js = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;
  return "data:text/javascript;base64," + Buffer.from(js.replace('"./p2pMoney"', JSON.stringify(dependency))).toString("base64");
};
const ads = await import(moduleUrl("advertising", moduleUrl("p2pMoney")));

test("Chat and market ads use the listing price or the external site's hostname", () => {
  const product = {id:"pa_1",photoId:"f_1",title:"Earrings",price:3000,from:false};
  const creative = {name:"Weekend offer",format:"display",url:"https://shop.example.org/promo?ref=ad"};
  assert.deepEqual(ads.adDetails({...creative,product}), {
    title:"Earrings",detail:"₹3,000",action:"View product",
  });
  assert.equal(ads.adDetails({...creative,product:{...product,from:true}}).detail,"From ₹3,000");
  assert.deepEqual(ads.adDetails(creative), {
    title:"Weekend offer",detail:"shop.example.org",action:"Visit website",
  });
  assert.deepEqual(ads.chatAdText(creative), {
    headline:"shop.example.org",message:"Weekend offer",action:"Visit website",
  });
  assert.deepEqual(ads.chatAdText({...creative,product}), {
    headline:"Earrings",message:"Available on P2P Market for ₹3,000.",action:"View product",
  });
  assert.equal(ads.chatAdText({...creative,product:{...product,from:true}}).message,"Available on P2P Market from ₹3,000.");
});

test("The market continues a product promotion without adding a row or billing a second impression", async () => {
  const listing = {id:"pa_1",merchantId:"seller",side:"sell",online:true,product:"Earrings",price:3000,
    availableQty:2,minAmount:50,maxAmount:6000,image:{id:"f_2",mime:"image/jpeg"}};
  const product = ads.promotionFor(listing,"seller").product;
  const items = [{...listing,id:"pa_2",product:"Ring"},listing];
  const events = [];
  const api = async (path,init) => {
    events.push([path,JSON.parse(init.body)]);
    return Response.json({ok:true});
  };
  let promo = null;
  const click = ads.recordAdView(api,{product,ticket:"market_view"},value=>{promo=value;});
  assert.deepEqual(ads.marketResults(items,promo),{items:[listing,items[0]],sponsoredId:listing.id});
  assert.equal(ads.marketResults(items,promo,false).items,items);
  assert.equal(ads.marketResults([items[0]],promo).sponsoredId,null);
  for (const change of [{online:false},{availableQty:0},{price:3100},{product:"New title"},{image:null}])
    assert.equal(ads.marketResults([{...listing,...change}],promo).sponsoredId,null);
  promo.click();
  click();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(events,["impression","click"].map(kind=>["/api/v1/advertising/events",{kind,ticket:"market_view"}]));
  ads.recordAdView(api,{ticket:"external"},()=>assert.fail("External ads cannot sponsor a product"));
});

test("Promote uses the seller's available offer and never copies delivery details", async () => {
  const listing={id:"pa_1",merchantId:"a",side:"sell",online:true,product:"Earrings",price:99,
    availableQty:2,minAmount:50,maxAmount:500,image:{id:"f_2",mime:"image/jpeg"},
    delivery:{link:"private"},plans:[{id:"a",price:89,soldOut:true},{id:"b",price:199}]};
  const {product}=ads.promotionFor(listing,"a");
  assert.deepEqual(product,{id:"pa_1",photoId:"f_2",title:"Earrings",price:199,from:false});
  assert.equal(ads.productPath(product),"/p2p/trade/pa_1");
  for (const extra of [{merchantId:"b"},{side:"buy"},{online:false},{image:null},{availableQty:0},{pendingReason:"verification"}])
    assert.ok(ads.promotionFor({...listing,...extra},"a").reason);
  const show=extra=>ads.requestAd(async()=>Response.json({ad:{product,format:"display",assetUrl:"/api/files/f_2",
    url:"bizmsg://p2p/trade/pa_1",...extra}}),"viewer","market","mobile");
  assert.deepEqual((await show({})).product,product);
  assert.equal(await show({url:"https://example.net"}),null);
  assert.equal(await show({assetUrl:"/api/files/private"}),null);
  assert.equal(await show({product:undefined}),null);
});

test("Personalization respects opt-in, account changes and the private search boundary", async () => {
  let enabled = false;
  const calls = [];
  const api = async (path, init) => {
    assert.equal(path, "/api/v1/advertising/decision");
    assert.equal(init.method, "POST");
    calls.push(JSON.parse(init.body));
    return Response.json({ ad: null, personalized: enabled });
  };
  const show = async (user, slot) => {
    assert.equal(await ads.requestAd(api, user, slot, "mobile"), null);
    return calls.at(-1).topics;
  };
  ads.resetInterests();
  ads.marketInterest("a", "netflix test");
  assert.deepEqual(await show("a", "market"), []);
  enabled = true;
  await show("a", "market");
  ads.marketInterest("a", "Netflix hidden query");
  assert.deepEqual(await show("a", "announcements"), ["entertainment"]);
  assert.deepEqual(await show("b", "all-chats"), []);
  assert.doesNotMatch(JSON.stringify(calls), /hidden query|netflix/i);
  enabled = false;
  await show("a", "market");
  ads.marketInterest("a", "phone");
  assert.deepEqual(await show("a", "all-chats"), []);
});

test("The native bridge only calls advertising routes and ignores unsafe creative links", async () => {
  await assert.rejects(() => ads.advertising(assert.fail, "../auth", {}), /Unknown advertising/);
  const api = async () => Response.json({ ad: { url: "javascript:void(0)", assetUrl: "https://img.example.org/banner.png" } });
  assert.equal(await ads.requestAd(api, "viewer", "market", "desktop"), null);
});

test("CSV quotes names, protects spreadsheet cells and separates repeat impressions from reach", () => {
  const result = ads.report([{
    name: '=SUM(1,2)', company: 'Coffee "House"', placement: "market", status: "active",
    startsAt: "2020-01-01", endsAt:"2099-01-01", cpm:5, impressions:10, reach:1, charges:1, clicks:2, ctr:20, spent:0.005,
  }]);
  assert.ok(result.includes('"\'=SUM(1,2)","Coffee ""House"""'));
  assert.ok(result.includes('"Impressions","Unique reach","Charged views"'));
  assert.ok(result.includes('"10","1","1","2","20.00","0.00500"'));
  assert.ok(result.includes('"P2P Market"'));
  const multi=ads.report([{
    name:"Earrings",company:"Store",placement:"market",placements:["market","announcements","all-chats"],
    status:"active",startsAt:"2020-01-01",endsAt:"2099-01-01",cpm:5,impressions:3,reach:1,clicks:1,ctr:33.33,spent:0.015,
  }]);
  assert.equal(multi.split("\r\n").length,2);
  assert.ok(multi.includes('"P2P Market, Community Announcements, All chats"'));
  assert.ok(multi.includes('"3","1","3","1","33.33","0.01500"'),"Legacy records preserve billed impressions");
});

test("Ad requests use a coarse OS label and never send the browser agent",async()=>{
  for(const [ua,os] of [["Android Linux","android"],["iPhone Mac OS","ios"],["Windows NT","windows"],["Macintosh","macos"],["Linux","linux"],["CrOS","chromeos"]])
    assert.equal(ads.browserOS(ua),os);
  await ads.requestAd(async(_,init)=>{
    const {locale,...body}=JSON.parse(init.body);
    if(locale)assert.match(locale,/^[a-z]{2,3}$/i);
    assert.deepEqual(body,{slot:"market",device:"mobile",os:"android",topics:[]});
    return Response.json({ad:null,personalized:false});
  },"example","market","mobile","android");
});

test("Automatic activity sends a broad category only after consent",async()=>{
  ads.resetInterests();
  const calls=[];
  const api=async(path,init)=>{
    if(path.endsWith("decision"))return Response.json({ad:null,personalized:true,automatic:true});
    calls.push(JSON.parse(init.body));return Response.json({ok:true});
  };
  ads.marketInterest("reader","laptop",api,"view");
  await ads.requestAd(api,"reader","market","desktop");
  ads.marketInterest("reader","laptop with private words",api,"view");
  ads.marketInterest("another","laptop",api,"view");
  ads.resetInterests();
  ads.marketInterest("reader","laptop",api,"view");
  assert.deepEqual(calls,[{kind:"view",topic:"electronics"}]);
});

test("General marketplace context sends only a current topic and never follows the viewer to chat",async()=>{
  ads.resetInterests();
  const calls=[];
  const api=async(path,init)=>{
    calls.push(JSON.parse(init.body));
    return Response.json({ad:null,personalized:false,automatic:false});
  };
  const context=ads.marketTopics("my private laptop query")[0];
  await ads.requestAd(api,"new","market","mobile","ios",context);
  await ads.requestAd(api,"new","all-chats","mobile","ios",context);
  await ads.requestAd(api,"new","market","mobile","ios");
  assert.deepEqual(calls.map(c=>c.context),["electronics",undefined,undefined]);
  assert.ok(!JSON.stringify(calls).includes("private"));
  assert.ok(calls.every(c=>!c.topics.length));
});

test("Laptop searches include common spelling and spacing variants",()=>{
  for(const query of ["Laptop","leptop","LAP TOP","lap-top","gaming leptop"]){
    assert.equal(ads.marketTopics(query)[0],"electronics");
  }
  assert.deepEqual(ads.marketTopics("desktop wallpaper"),[]);
});

test("Owner previews send no impressions, clicks or promoted listing callbacks",async()=>{
  let requests=0,promotions=0;
  for(const product of [undefined,{id:"item",photoId:"photo",title:"Sample",price:5,from:false}]){
    const click=ads.recordAdView(async()=>{requests++;return Response.json({ok:true})},
      {preview:true,id:"preview",ticket:"ignored",product},()=>promotions++);
    click();click();
  }
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(requests,0);
  assert.equal(promotions,0);
});

test("Search filters reset, avoid substring matches and classify product names",()=>{
  for(const [q,expected] of [["iPhone15","electronics"],["Laptop","electronics"],["Bluetooth earbuds","electronics"],
    ["smart watch","electronics"],["sneakers","fashion"],["Spotify","music"],["Netflix","entertainment"],
    ["shoelace",""],["microphone",""],["dressage",""],["","electronics"]]){
    assert.equal(ads.marketContext(q,"Electronics"),expected,q);
  }
  assert.equal(ads.marketContext("   ","All"),undefined);
  assert.equal(ads.marketContext("Shoes","Electronics"),"fashion");
});

for(const [query,category] of [["Laptop","electronics"],["Shoes","fashion"],["Spotify","music"],["Netflix","entertainment"]]){
  test("Marketplace search submits only "+category+" for "+query,async()=>{
    ads.resetInterests();
    const sent=[];
    const api=async(path,init)=>{
      if(path.endsWith("/decision"))return Response.json({ad:null,personalized:true,automatic:true});
      sent.push(JSON.parse(init.body));
      return Response.json({ok:true});
    };
    await ads.requestAd(api,"test","market","mobile");
    assert.equal(ads.marketContext(query,"All"),category);
    ads.marketInterest("test",query,api);
    await new Promise(resolve=>setTimeout(resolve,950));
    assert.deepEqual(sent,[{kind:"search",topic:category}]);
    ads.resetInterests();
  });
}

test("20 marketplace topics match server rules and product feeds respect filters",()=>{
  assert.equal(Object.keys(ads.catalog).length,20);
  for(const k of Object.keys(ads.catalog))assert.ok(ads.marketTopics(k).includes(k),k);
  assert.equal(ads.marketTopics("dog food")[0],"pet supplies");
  assert.deepEqual(ads.marketTopics("medical books"),[]);
  const data={scores:{electronics:10},trending:["2"],recent:["1"],muted:["fashion"],purchased:["books"]};
  const rows=["Shoes","Laptop","Books"].map((product,id)=>({product,id:String(id)}));
  for(const [mode,ids] of Object.entries({"For you":"12",Similar:"1",Trending:"2","Recently viewed":"1","Often bought":"2",Discover:"2",All:"012"}))
    assert.equal(ads.arrange(rows,data,mode).map(r=>r.id).join(""),ids);
});

test("Conversion export distinguishes view purchases and normalizes INR revenue",()=>{
 const row={name:"Test",company:"Test",status:"active",startsAt:"2020-01-01",endsAt:"2099-01-01",placement:"market",clicks:20,ctr:5,spent:10,inrRate:85,conversions:{direct:2,purchases:4,revenue:1700}};
 const m=ads.performanceStats(row);
 assert.equal(m["Click conversion %"],"10.00");
 assert.equal(m["Cost per purchase USD"],"2.50000");
 assert.equal(m["View purchases"],2);
 assert.equal(m.ROAS,"2.00");
 assert.equal(ads.performanceStats({...row,spent:0}).ROAS,"—");
 assert.match(ads.report([row]),/Revenue INR/);
});

test("Phase 4 suggested listings honor category mutes, availability and explicit sorting",()=>{
 const items=[{id:"a",product:"Laptop"},{id:"b",product:"Phone case"},{id:"c",product:"Shoes"}];
 const feed={scores:{electronics:1},trending:[],muted:["fashion"],next:["c","b"],peers:["missing","b"]};
 for(const mode of ["Buy next","Shoppers also bought"])assert.deepEqual(ads.arrange(items,feed,mode),[items[1]]);
 assert.equal(ads.arrange(items,feed,"For you")[0].id,"b");
 assert.equal(ads.arrange(items,feed,"For you",undefined,false)[0].id,"a");
 assert.deepEqual(ads.arrange(items,feed,"All"),items);
});

test("Phase 6 requires uninterrupted visibility and only records once",()=>{
  for(const video of [true,false]){
    const proofs=[],sample=ads.viewTimer(video,p=>proofs.push(p));
    sample(100,0);sample(100,500);sample(49,900);sample(80,1000);sample(90,1800);
    const ms=video?2000:1000;
    for(let i=0;i<ms;i+=250)sample(50,1800+i);
    assert.equal(proofs.length,0);
    sample(70,1800+ms);sample(100,2050+ms);
    assert.deepEqual(proofs,[{visibleMs:ms,visiblePercent:50}]);
  }
});
