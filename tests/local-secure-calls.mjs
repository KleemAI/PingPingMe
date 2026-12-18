// Local demo accounts only. Use --video for direct video or --meeting for moderation.
if (process.env.LOCAL_WEB_ORIGIN !== "http://127.0.0.1:3000") throw Error("Local development only");
import {createRequire} from "node:module";
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({executablePath:process.env.UI_CHROME,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
const button=(p,name)=>p.getByRole("button",{name,exact:true}).first();
const reveal = async p => {
  const show=button(p,"Show call controls");
  if(await show.isVisible()) await show.click({timeout:3000});
};
const pages=[];let failure=false;
try{
const login=async(email,route)=>{const p=await browser.newPage({baseURL:'http://127.0.0.1:3000',viewport:{width:1060,height:790}});pages.push(p);p.setDefaultTimeout(85000);
p.on('response',r=>{if(r.status()>=400 && /calls|worker|e2e/.test(r.url())) console.log(r.status(),'API response')});p.on('pageerror',e=>{console.log('page error',e.name,e.message.slice(0,140));failure=true});p.on('console',m=>{if(/cannot send signal request before connected|Received leave request while trying/.test(m.text())){console.log("early leave");failure=true}});
p.on("response", r => {
  if (r.status() === 403) console.log("Forbidden", r.request().method(), new URL(r.url()).pathname.replace(/call_[a-f0-9]+/g,"call_id"));
});
p.on("console", m => {
  if (/DataChannel error on|publisher data channel .*closed unexpectedly/i.test(m.text())) {
    console.log("LiveKit data channel error", m.text().slice(0, 120));
    failure = true;
  }
});
assert.ok((await p.request.post('/api/auth/login',{data:{email,password:'demo123'}})).ok());
await p.goto(route,{waitUntil:"domcontentloaded",timeout:90000});await button(p,'Filter chats').waitFor();
const me=await p.evaluate(async()=> (await (await fetch('/api/state?v=0')).json()).state.me);assert.equal(me.email,email);return [p,me.id]};
const [customer,uid]=await login('rahul@example.in','/c/people');
const [admin,aid]=await login('nisha@company.in','/inbox/customer');

if(process.argv.includes("--meeting")){
await admin.goto('/calls',{waitUntil:"domcontentloaded",timeout:90000});
await button(admin,"Call links").click();
await button(admin,"New or scheduled call").click();
await admin.getByPlaceholder("Meeting name").fill("Module 2 simulated video");
await admin.getByRole("checkbox",{name:"Video meeting"}).check();
await button(admin,"Create link").click();
const url=await admin.getByLabel("Call link",{exact:true}).inputValue();
assert.match(url,/^http:\/\/127\.0\.0\.1:3000\/meet#[a-f0-9]{48}$/);
assert.ok(await admin.locator('svg[aria-label="Call QR code"] rect').count()>50);
console.log("video link and QR ready");
await customer.goto(url,{waitUntil:"domcontentloaded",timeout:85000});
await button(customer,"Join video call").waitFor();
await button(admin,"Join video call").click();await button(admin,"Stop video").waitFor();
await button(customer,"Join video call").click();await button(customer,"Stop video").waitFor();
for(const p of pages){
 await p.waitForFunction(()=>[...document.querySelectorAll("video")].filter(v=>v.srcObject&&v.videoWidth>0&&v.currentTime>0).length>=2,null,{timeout:40000});
 console.log("two moving video tiles");
}
await reveal(admin);
await button(admin,"Minimize call").click();await admin.waitForFunction(()=>[...document.querySelectorAll('video')].some(v=>v.videoWidth>0&&v.currentTime>0));
await admin.getByText("Return to call",{exact:false}).click();
await button(admin,"Participants and add people").click();
await button(admin,"Mute for me").click();await button(admin,"Listen").click();
await button(admin,"Mute mic").click();await reveal(customer);await button(customer,"Unmute").waitFor({timeout:14000});
console.log("floating video, local mute, host mute OK");
await button(customer,"Unmute").click();
admin.once("dialog",d=>d.accept());await button(admin,"Remove").click();
await button(customer,"Leave").waitFor({state:"hidden",timeout:18000});
console.log("host removal OK");
await button(admin,'Leave').click();await admin.waitForTimeout(1400);
assert.equal(failure,false);

} else {
const chat=await admin.evaluate(async uid=>(await (await fetch('/api/people')).json()).chats.some(c=>c.with.id===uid),uid);assert.ok(chat);
await admin.goto('/inbox/customer?p='+encodeURIComponent(uid),{waitUntil:'domcontentloaded',timeout:90000});
await button(admin,'Voice call').waitFor();await customer.getByText("Nisha Mali",{exact:true}).first().waitFor();console.log('both demo accounts ready');
const prompt = admin.getByRole('alertdialog');
let starts = 0;
admin.on('request', r => {
  if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/calls') starts++;
});
for (const kind of ['Video call', 'Voice call']) {
  await button(admin,kind).click();
  await prompt.getByText(kind,{exact:true}).waitFor();
  assert.match(await prompt.innerText(), /Rahul Verma/i);
  await button(prompt,'Cancel').click();
  await prompt.waitFor({state:'hidden'});
}
const callback = admin.getByTitle('Call back',{exact:true}).last();
if (await callback.count()) {
  await callback.click();
  await prompt.waitFor();
  await admin.keyboard.press('Escape');
  await prompt.waitFor({state:'hidden'});
  console.log('call history cancellation OK');
}
const video = process.argv.includes("--video");
await button(admin,video ? 'Video call' : 'Voice call').click();
await prompt.waitFor();
assert.equal(starts,0);
await button(prompt,'Call').click();
await button(customer,"Accept").waitFor({timeout:24000});
assert.equal(starts,1);
if (video) {
  await button(customer,"Preview").click();
  await customer.waitForFunction(()=>document.querySelector("video")?.videoWidth>0,null,{timeout:12000});
  const preview = await customer.evaluateHandle(()=>document.querySelector("video").srcObject.getVideoTracks()[0]);
  await button(customer,"Turn off your video").click();
  await customer.waitForFunction(track=>track.readyState==="ended",preview,{timeout:5000});
  await button(customer,"Turn on your video").click();
}
const start=Date.now();
await button(customer,"Accept").click({timeout:24000});console.log("accepted");
await Promise.all(pages.map(async p=>{
await p.waitForFunction(()=>[...document.querySelectorAll("audio")].some(a=>a.srcObject&&a.currentTime>0&&!a.paused&&!a.muted&&a.srcObject.getAudioTracks().some(t=>t.readyState==='live')),{},{timeout:48000});
console.log("remote audio playing",pages.indexOf(p),Date.now()-start,"ms after Accept");
}));
for(const p of pages){
if(video) await p.waitForFunction(()=>[...document.querySelectorAll("video")].filter(v=>v.srcObject&&v.videoWidth>0&&v.currentTime>0).length>=2,null,{timeout:40000});
if(video) {
  await button(p,"Show call controls").waitFor({timeout:10000});
  assert.equal(await button(p,"End").count(),0);
  await reveal(p);
  await button(p,"Mute").waitFor({timeout:3000});
  await button(p,"Hide call controls").click();
  await reveal(p);
  console.log("auto-hide and tap toggle OK");
}
for(const name of ["Speaker",video?"Stop video":"Start video","Mute","More","Share","End"])await button(p,name).waitFor();
const energy=await p.evaluate(async()=>{const a=Array.from(document.querySelectorAll("audio")).find(a=>a.srcObject);const ctx=new AudioContext();await ctx.resume();const n=ctx.createAnalyser();ctx.createMediaStreamSource(a.srcObject).connect(n);const data=new Float32Array(n.fftSize);let peak=0;for(let i=0;i<20;i++){n.getFloatTimeDomainData(data);peak=Math.max(peak,...data);await new Promise(r=>setTimeout(r,100))}await ctx.close();return peak});console.log('received audio peak',energy);assert.ok(energy>0.0001);}
for (const p of pages) {
await reveal(p);
await button(p,'Participants and add people').click();
const search=p.getByLabel("Search people");
await search.waitFor({timeout:12000});
if(video && p===admin) {
  await p.waitForTimeout(4200);
  assert.ok(await button(p,"Close options").isVisible());
  assert.ok(await button(p,"End").isVisible());
  console.log("menu stays visible OK");
}
const options=p.locator('button[aria-pressed][aria-label^="Select "]');
await options.nth(1).waitFor({timeout:12000});
// Select two rows without sending any invitations.
await options.nth(0).click();
await options.nth(1).click();
await button(p,"Add to call (2)").waitFor({timeout:5000});
await options.nth(1).click();
await options.nth(0).click();
await search.fill("Arjun Rao");
await button(p,"Select Arjun Rao").click();
await button(p,"Add to call (1)").waitFor();
await search.fill("zz-nobody-99999");
await p.getByText("No available matches").waitFor({timeout:12000});
await button(p,"Deselect Arjun Rao").click();
assert.equal(await button(p,"Add to call (1)").count(),0);
console.log("participant search OK");
await button(p,"Close options").click();
}
await reveal(admin);
await admin.getByRole("button",{name:"More",exact:true}).last().click();await button(admin,"React 👍").click();await customer.locator('[role="status"]').filter({hasText:"👍"}).first().waitFor({timeout:12000});console.log("reaction OK");await button(admin,"Mute").click();await button(admin,"Unmute").click();await button(admin,"Mute").waitFor();
await admin.getByRole("button",{name:"More",exact:true}).last().click();await button(admin,"Close options").click();console.log("mute and more passed");
await button(admin,'End').click();
await Promise.all(pages.map(p=>button(p,"End").waitFor({state:"hidden",timeout:12000})));
await admin.waitForTimeout(1300);assert.equal(failure,false);console.log("both sides ended without early leave or data channel errors");

}
} finally {
  for(const p of pages) {
    await reveal(p).catch(()=>{});
    for(const name of ["Leave","End"]) if(await button(p,name).isVisible().catch(()=>false)) await button(p,name).click({timeout:3000}).catch(()=>{});
  }
  await browser.close();
}
