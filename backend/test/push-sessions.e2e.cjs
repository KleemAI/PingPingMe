// Uses disposable seeded data and a loopback-only Expo recorder. Never use a live API.
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {createServer} = require("node:http");
const {setTimeout: wait} = require("node:timers/promises");
const {Client} = require("pg");

test("session-bound delivery and call cancellation on retry", {skip: process.env.PPM_PUSH_QA !== "true"}, async t => {
  const origin = new URL(process.env.API_URL);
  const database = new URL(process.env.DATABASE_URL);
  assert.equal(origin.hostname, "127.0.0.1");
  assert.equal(database.hostname, "127.0.0.1");
  assert.match(database.pathname, /^\/qa_push_[a-z0-9_]+$/);
  assert.equal(process.env.EXPO_PUSH_URL, "http://127.0.0.1:4199/push");
  const db = new Client({connectionString:database.href});
  await db.connect();
  t.after(()=>db.end());
  const messages=[];
  const expo=createServer(async (req,res)=>{
    let raw="";
    for await(const chunk of req) raw+=chunk;
    const items=JSON.parse(raw);
    messages.push(...items);
    // Leave time to decline the call before a transient Expo failure is retried.
    if (items.some(m=>m.data.type==="call")) {
      res.writeHead(503,{"retry-after":"2"});res.end();return;
    }
    res.writeHead(200,{"content-type":"application/json"});
    res.end(JSON.stringify({data:items.map(()=>({status:"ok"}))}));
  });
  await new Promise(resolve=>expo.listen(4199,"127.0.0.1",resolve));
  t.after(()=>expo.close());
  const send=async (token,path,body={})=>{
    const res=await fetch(origin.origin+"/api/v1"+path, {method:"POST", redirect:"error",
      headers:{"content-type":"application/json",...(token&&{authorization:"Bearer "+token})},body:JSON.stringify(body)});
    assert.ok(res.ok,path+" "+res.status);
    return res.json();
  };
  const login=email=>send(null,"/auth/login",{email,password:"demo123"});
  const {AuthController}=require("../dist/auth/auth.controller.js");
  const auth=new AuthController({logout:async()=>{throw Error("temporary database failure")}});
  await assert.rejects(auth.logout({headers:{authorization:"Bearer synthetic"}},{clearCookie() {}}),
    err => err.getStatus()===503);
  const caller=await login("arjun@company.in");
  const old=await login("sneha@company.in"), current=await login("sneha@company.in");
  const register=(who,token)=>send(who.accessToken,"/push/register",{token,platform:"android-p"});
  const device="ExpoPushToken[sharedTestDevice]",expired="ExpoPushToken[expiredDevice]";
  await register(old,device);
  await register(current,device);
  await send(old.accessToken,"/push/unregister",{token:device});
  await register(old,expired);
  const rows=await db.query("UPDATE sessions SET expires_at=now() - interval '2 minutes' WHERE id=(SELECT session_id FROM push_tokens WHERE token=$1)",[expired]);
  assert.equal(rows.rowCount,1);
  const waitFor=async type=>{
    for(let i=0;i<60;i++){const m=messages.find(x=>x.data.type===type);if(m)return m;await wait(50)}
    assert.fail("Missing "+type);
  };
  const userId=current.user.id;
  await send(caller.accessToken,"/actions",{type:"pm.send",payload:{userId,text:"test message"}});
  assert.equal((await waitFor("pm")).to,device);
  const call=await send(caller.accessToken,"/calls",{target:{type:"personal",userId},media:"video"});
  const ring=await waitFor("call");
  assert.equal(ring.to,device);
  assert.equal(ring.data.callId,call.call.id);
  assert.equal(ring.priority,"high");
  assert.ok(ring.ttl>=3 && ring.ttl<=Number(process.env.CALL_RING_SECONDS));
  assert.equal(String(ring.ttl),ring.data.ring);
  await send(current.accessToken,"/calls/"+call.call.id+"/decline");
  await wait(2600);
  assert.equal(messages.filter(m=>m.data.type==="call").length,1,"do not re-ring after decline");
  assert.ok(!messages.some(m=>m.to===expired));
  const {PushService}=require("../dist/push/push.service.js");
  const svc=new PushService({manager:{query:async (sql,args)=>{
    if(sql.includes("FROM group_members"))return [{user_id:userId}];
    return (await db.query(sql,args)).rows;
  }}});
  await svc.sendGroup("fixture",caller.user.id,{title:"Group",body:"Test",data:{type:"group",id:"fixture"}});
  assert.deepEqual(messages.filter(m=>m.data.type==="group").map(m=>m.to),[device]);
});
