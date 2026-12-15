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
  server = spawn(process.execPath,["dist/main.js"],{cwd,windowsHide:true,env:{...env,NODE_ENV:"development",PORT:"4457",API_HOST:"127.0.0.1", DB_SYNC:"true",SEED_DEMO:"true", DATABASE_URL:"postgresql://dev:"+encodeURIComponent(password)+"@127.0.0.1:55498/"+database, JWT_SECRET:randomBytes(40).toString("hex"),EXPO_PUSH_URL:"http://127.0.0.1:44199/push"}});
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
