// Runs only against a fresh database on the isolated local development cluster.
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { createRequire } from "node:module";
import assert from "node:assert/strict";

const { Client } = createRequire(import.meta.url)("../backend/node_modules/pg");
const cwd = "backend/.local-https";
const {db: password} = JSON.parse(readFileSync(cwd + "/secrets.json"));
const pg = new Client({host:"127.0.0.1",port:55498,user:"dev",password,database:"postgres"});
const database = "inbox_test_" + randomBytes(10).toString("hex");
const base = "http://127.0.0.1:4457/api/v1/";
let output = "";
let server;
let created = false;
const request = async (path, token, data, status=200) => {
  const response = await fetch(base+path, {method:data?"POST":"GET", headers:{"Content-Type":"application/json", ...(token?{Authorization:"Bearer "+token}:{})},body:data?JSON.stringify(data):undefined});
  const body = await response.json();
  assert.equal(response.status,status, (data?.type || path)+" status "+response.status+" "+(body.error??""));
  return body;
};
const login = async name => (await request("auth/login",null,{email:name+"@company.in",password:"demo123"})).accessToken;
const act = async (user,type,payload,status) => (await request("actions",user,{type,payload},status)).result;
const state = async user => (await request("state",user)).state;
await pg.connect();
try {
  await pg.query("CREATE DATABASE "+database);
  created = true;
  const env = Object.fromEntries(Object.entries(process.env).filter(([key])=>/^(path|systemroot|windir|userprofile|localappdata|appdata|temp|tmp|comspec|programdata|pathext)$/i.test(key)));
  server = spawn(process.execPath,["dist/main.js"],{cwd,windowsHide:true,env:{...env,NODE_ENV:"development",RATE_LIMIT_SCALE:process.argv.includes("--customer-limits")?"20":"1",PORT:"4457",API_HOST:"127.0.0.1", DB_SYNC:"true",SEED_DEMO:"true", DATABASE_URL:"postgresql://dev:"+encodeURIComponent(password)+"@127.0.0.1:55498/"+database, JWT_SECRET:randomBytes(40).toString("hex"),EXPO_PUSH_URL:"http://127.0.0.1:44199/push"}});
  for(const pipe of [server.stdout,server.stderr]) pipe.on("data", chunk=>{output+=chunk.toString()});
  for(let i=0;i<240;i++){
    if(server.exitCode!==null) throw Error("Development test server stopped");
    if(output.includes("Nest application successfully started") && await fetch(base+"health").then(r=>r.ok).catch(()=>false)) break;
    await delay(700);
  }
  assert.ok(output.includes("Nest application successfully started"));
  const admin=await login("nisha"), agent=await login("arjun");
  const who=(await state(agent)).me;
  const owner=(await state(admin)).me;
  const find = async (user,q)=>(await request("people/search?q="+encodeURIComponent(q),user)).people;
  assert.ok((await find(agent,"Nisha")).some(p=>p.id===owner.id));
  assert.ok((await find(agent,"@"+owner.username)).some(p=>p.id===owner.id));
  assert.ok(!(await find(admin,"@"+owner.username)).some(p=>p.id===owner.id));
  console.log("Name, handle and self exclusion passed");
  const details={name:"Inbox Fixture",phone:"+91 98765 00129",email:"inbox-fixture@example.org",type:"customer"};
  await act(admin,"contact.create",{...details,phone:"phone123"},400);
  const {conversationId:id,delivery}=await act(admin,"contact.create",{...details,reportInvitation:true});
  assert.equal(delivery.status,"failed");
  const pending=(await state(admin)).db.contacts.find(c=>c.email===details.email);
  assert.ok(pending.invitationPending);
  await act(admin,"contact.resendInvitation",{id:pending.id},400);
  await act(agent,"chat.clearSelected",{chats:[{kind:"conv",id}]},404);
  assert.ok((await state(admin)).db.conversations.some(c=>c.id===id));
  assert.ok(!JSON.stringify(await state(agent)).includes("Inbox Fixture"));
  assert.ok(JSON.stringify(await request("search?q=76500129",admin)).includes(id));
  assert.ok(!JSON.stringify(await request("search?q=76500129",agent)).includes(id));
  await act(agent,"conv.read",{id},404);
  console.log("Phone validation, number search and private contact access passed");
  const invite=output.match(/#invite=([0-9a-f]{64})/)?.[1];
  assert.ok(invite,"expected a local email preview");
  const customer={email:details.email,name:details.name,password:randomBytes(16).toString("hex")};
  await request("auth/signup",null,customer,400);
  const signup=await request("auth/signup",null,{...customer,invite},201);
  assert.ok(signup.accessToken);
  assert.ok((await state(signup.accessToken)).me.contactId===(await state(admin)).db.conversations.find(c=>c.id===id).contactId);
  await request("auth/signup",null,{...customer,invite},400);
  console.log("Invitation, customer account linking and reuse rejection passed");
  const customerToken=signup.accessToken;
  const first=await act(customerToken,"chat.send",{text:"Support fixture"});
  await act(customerToken,"chat.send",{text:"Reply fixture",replyTo:first});
  assert.ok((await state(customerToken)).messages.some(m=>m.replyTo===first));
  await act(customerToken,"chat.send",{text:"Invalid reply",replyTo:"unrelated"},404);
  await act(customerToken,"chat.clear",{kind:"conv",id},404);
  const support={kind:"conv",id:"support"};
  await act(customerToken,"chat.pin",support);
  await act(customerToken,"chat.clearSelected",{chats:[support]});
  assert.equal((await state(customerToken)).messages.length,0);
  assert.ok((await state(admin)).db.messages.some(m=>m.id===first));
  console.log("Customer replies, support permissions and private clearing passed");
  {
    const send = (type,payload) => act(customerToken,type,payload);
    const chatId = await send("pm.send",{userId:owner.id,text:"Chat test"});
    const people = () => request("people",customerToken);
    const personal = async () => (await people()).chats.find(c=>c.id===chatId);
    const messageId = (await personal()).messages.at(-1).id;
    await send("msg.edit",{messageId,text:"Updated"});
    assert.equal((await personal()).messages.at(-1).text,"Updated");
    await send("msg.star",{messageId,on:true});
    assert.equal((await people()).starred.length,1);
    await send("msg.star",{messageId,on:false});
    assert.equal((await people()).starred.length,0);
    await send("pm.send",{chatId,text:"Quote",replyTo:messageId});
    assert.equal((await personal()).messages.at(-1).replyTo,messageId);
    await send("msg.delete",{messageId,forEveryone:true});
    assert.ok((await personal()).messages.find(m=>m.id===messageId)?.deleted);
    console.log("Customer edit, star, unstar, quote and delete passed");
    const ref={kind:"pm",id:chatId};
    const saved = async () => (await state(customerToken)).chatPrefs.chats.find(c=>c.id===chatId);
    for (const [duration,hours] of [["8h",8],["week",168],["always",0]]) {
      const start=Date.now();
      await send("chat.mute",{...ref,duration});
      const until=(await saved()).mutedUntil;
      assert.ok(hours ? until>=start+hours*3600000 && until<=Date.now()+hours*3600000 : until>Date.UTC(9999,0,1));
    }
    await act(customerToken,"chat.mute",{...ref,duration:"invalid"},400);
    await act(agent,"chat.archive",{...ref,on:true},404);
    await send("chat.pin",ref);
    await send("chat.archive",{...ref,on:true});
    await act(admin,"pm.send",{chatId,text:"Still archived"});
    assert.ok((await saved()).archived && !(await saved()).pinnedAt);
    assert.equal((await personal()).messages.at(-1).text,"Still archived");
    assert.ok(!(await state(admin)).chatPrefs.chats.find(c=>c.id===chatId)?.archived);
    const f=await send("folder.save",{name:"Temporary"});
    await send("folder.delete",{id:f});
    assert.ok((await saved()).archived && (await saved()).mutedUntil);
    await send("chat.archive",{...ref,on:false});
    assert.ok(!(await saved()).archived && (await saved()).mutedUntil);
    await send("chat.mute",{...ref,duration:"off"});
    assert.ok(!(await saved())?.mutedUntil);
    console.log("Customer mute durations, archive, delivery, ownership and restore passed");
    // Check the real recipient query against the disposable DB. Never dispatch an external push.
    const { PushService } = createRequire(import.meta.url)("../backend/.local-https/dist/push/push.service.js");
    const probe = new Client({host:"127.0.0.1",port:55498,user:"dev",password,database});
    await probe.connect();
    try {
      const manager = {query:async (sql,values)=>(await probe.query(sql,values)).rows};
      const emitted=[], pushed=[];
      const service=new PushService({manager},null,{emit:user=>emitted.push(user)});
      service.send=async users=>pushed.push(...users);
      const uid=(await state(customerToken)).me.id;
      const check=async (data,expected)=>{
        let job;
        emitted.length=pushed.length=0;
        service.notify({user:owner,afterCommit:fn=>{job=fn}},[uid,who.id],{title:"Test",body:"Test",data});
        await job();
        assert.deepEqual(emitted,expected);
        assert.deepEqual(pushed,expected);
      };
      await send("chat.mute",{...ref,duration:"8h"});
      await check({type:"pm",id:chatId},[who.id]);
      await check({type:"call",id:chatId},[uid,who.id]);
      await send("chat.mute",{...ref,duration:"off"});
      await check({type:"pm",id:chatId},[uid,who.id]);
      await send("chat.archive",{...support,on:true});
      await check({type:"support"},[who.id]);
      await send("chat.archive",{...support,on:false});
      await check({type:"support"},[uid,who.id]);
      console.log("Per-user mute/archive filters for notices and push passed, calls unaffected");
    } finally {await probe.end()}
    await send("chat.unread",{...ref,on:true});
    assert.ok((await state(customerToken)).chatPrefs.chats.find(c=>c.id===chatId)?.unread);
    await send("chat.unread",{...ref,on:false});
    await send("pm.disappearing",{chatId,seconds:86400});
    assert.equal((await personal()).disappearSeconds,86400);
    await send("pm.disappearing",{chatId,seconds:0});
    await send("pm.block",{userId:owner.id});
    assert.ok((await personal()).blocked);
    await act(admin,"pm.send",{chatId,text:"Blocked test"});
    await send("pm.unblock",{userId:owner.id});
    assert.ok(!(await personal()).blocked);
    assert.ok(!(await personal()).messages.some(m=>m.text==="Blocked test"));
    console.log("Customer unread, disappearing messages, block and unblock passed");
    const scheduledId=await send("scheduled.create",{kind:"chat",sendAt:Date.now()+3600000,text:"Later"});
    await send("scheduled.edit",{id:scheduledId,text:"Updated later"});
    await send("scheduled.cancel",{id:scheduledId});
    console.log("Customer schedule, edit and cancel passed");
  }
  if (process.argv.includes("--customer-limits")) {
    const doChat = (type,payload,status) => act(customerToken,type,payload,status);
    const prefs = async () => (await state(customerToken)).chatPrefs;
    const folders = [];
    for (let i=1;i<=50;i++) folders.push(await doChat("folder.save",{name:"Folder "+i}));
    await doChat("folder.save",{name:"Overflow"},409);
    await doChat("folder.save",{id:folders[0],name:"Renamed"});
    await doChat("folder.delete",{id:folders.pop()});
    const replacement = await doChat("folder.save",{name:"Replacement"});
    assert.equal((await prefs()).folders.length,50);
    assert.ok((await prefs()).folders.some(f=>f.id===replacement));
    console.log("50 customer folders, reject 51, rename, delete and replace passed");

    const chatId = await doChat("pm.send",{userId:who.id,text:"Fixture 1"});
    const pm = {kind:"pm",id:chatId};
    const group = (await doChat("group.create",{name:"Customer group",memberIds:[who.id]})).id;
    const community = await doChat("community.create",{name:"Customer community",groupIds:[group]});
    assert.ok(community);
    await doChat("group.posting",{groupId:group,adminsOnly:true});
    await act(agent,"group.send",{groupId:group,text:"Denied",plain:true},403);
    await doChat("group.posting",{groupId:group,adminsOnly:false});
    console.log("Customer group, linked community and posting restriction passed");
    for (const kind of ["pm","group"]) {
      const target = kind==="pm" ? {chatId} : {groupId:group};
      for (let i=kind==="pm"?2:1;i<=51;i++) await doChat(kind+".send",{...target,text:"Fixture "+i,plain:true});
      const getChat = async () => (await request("people",customerToken))[kind==="pm"?"chats":"groups"].find(c=>c.id===(kind==="pm"?chatId:group));
      const ids = (await getChat()).messages.filter(m=>m.text.startsWith("Fixture ")).map(m=>m.id);
      assert.equal(ids.length,51);
      const pin = (messageId,on=true)=>doChat(kind+".pin",{...target,messageId,on});
      for (const mid of ids.slice(0,50)) await pin(mid);
      assert.deepEqual((await getChat()).pinned,ids.slice(0,50).reverse());
      await pin(ids[50]);
      assert.deepEqual((await getChat()).pinned,ids.slice(1).reverse());
      await pin(ids[50],false);
      await pin(ids[0]);
      assert.deepEqual((await getChat()).pinned,[ids[0],...ids.slice(1,50).reverse()]);
      console.log(kind+" 50 pins, oldest replaced on 51, unpin and repin passed");
    }

    const rows=[support,pm,{kind:"group",id:group}];
    const customerId = (await state(customerToken)).me.id;
    while (rows.length<201) {
      const next = await act(admin,"group.create",{name:"Row "+rows.length,memberIds:[customerId]});
      rows.push({kind:"group",id:next.id});
    }
    for (const row of rows.slice(0,15)) await doChat("chat.pin",row);
    assert.equal((await prefs()).chats.filter(c=>c.pinnedAt).length,15);
    await doChat("chat.pin",rows[15],409);
    await doChat("chat.pin",{...support,on:false});
    await doChat("chat.pin",rows[15]);
    assert.equal((await prefs()).chats.filter(c=>c.pinnedAt).length,15);
    console.log("15 pinned chats, reject 16, unpin and replace passed");
    const file = (row,on=true,status)=>doChat("chat.folder",{...row,folderId:replacement,on},status);
    for (const row of rows.slice(0,200)) await file(row);
    await file(rows[200],true,409);
    await file(support,false);
    await file(rows[200]);
    assert.equal((await prefs()).chats.filter(c=>c.folders?.includes(replacement)).length,200);
    await doChat("folder.delete",{id:replacement});
    assert.ok(!(await prefs()).chats.some(c=>c.folders?.includes(replacement)));
    console.log("200 chats per folder, reject 201, remove and replace, delete folder passed");
  }
  await act(admin,"conv.update",{id,assigneeId:who.id});
  assert.ok((await state(agent)).db.conversations.some(c=>c.id===id));
  const groupId=(await act(admin,"group.create",{name:"Inbox Group",memberIds:[who.id]})).id;
  await act(admin,"group.posting",{groupId,adminsOnly:true});
  await act(agent,"group.posting",{groupId,adminsOnly:false},403);
  await act(agent,"group.send",{groupId,text:"permission test",plain:true},403);
  assert.equal((await request("people",agent)).groups.find(g=>g.id===groupId).canSend,false);
  await act(admin,"group.posting",{groupId,adminsOnly:false});
  assert.equal((await request("people",agent)).groups.find(g=>g.id===groupId).canSend,true);
  console.log("Assignment and group posting permissions passed");
  await act(agent,"group.photo",{groupId,photo:null},403);
  await act(admin,"profile.photo",{photo:"invalid"},400);
  const chats=[{kind:"conv",id},{kind:"group",id:groupId}];
  await act(admin,"chat.clearSelected",{chats:[...chats,{kind:"group",id:"missing"}]},404);
  assert.ok(!(await state(admin)).chatPrefs.chats.some(p=>p.clearedAt));
  await act(admin,"chat.clearSelected",{chats});
  for(const chat of chats){
    assert.ok((await state(admin)).chatPrefs.chats.find(p=>p.id===chat.id)?.clearedAt);
    assert.ok(!(await state(agent)).chatPrefs.chats.find(p=>p.id===chat.id)?.clearedAt);
  }
  console.log("Per-user bulk clear and rollback passed");
  await act(admin,"chat.clear",{kind:"conv",id,remove:true});
  assert.ok((await state(admin)).chatPrefs.chats.find(p=>p.id===id)?.deletedAt);
  assert.ok(!(await state(agent)).chatPrefs.chats.find(p=>p.id===id)?.deletedAt);
  console.log("Photo validation and per-user deletion passed");
} finally {
  if(server && server.exitCode===null) {const exit=once(server,"exit"); server.kill(); await exit;}
  if(created) await pg.query("DROP DATABASE "+database);
  await pg.end();
}
