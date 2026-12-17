import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { sendUsb, usbMessage } from "../scripts/usb-push.mjs";

const message = {to:"fixture", title:"Private", body:"Private", channelId:"messages", data:{type:"pm", id:"chat_1", name:"Private"}};
const hash = createHash("sha256").update(message.to).digest("hex");

test("preview opt-in forwards only the paired phone's safe notification copy", () => {
  const msg = {...message, title:"Test group", body:"Alex: View-once photo"};
  assert.equal(usbMessage(msg, "wrong", true), null);
  const sent = usbMessage(msg, hash, true);
  assert.equal(sent.title, msg.title);
  assert.equal(sent.body, msg.body);
  assert.equal(sent.data.name, undefined);
});

test("USB relay simulates unpaired phones and unsupported notifications", async () => {
  assert.deepEqual(await sendUsb([message], ""), [{status:"ok"}]);
  assert.equal(usbMessage({...message,to:"other"},hash),null);
  assert.equal(usbMessage({...message,channelId:"orders"},hash),null);
  assert.equal(usbMessage({...message,data:{type:"call"}},hash),null);
});

test("USB notifications use generic copy and only the chat routing fields", () => {
  for (const type of ["pm","group","conv","support"]) {
    const payload = usbMessage({...message,data:{...message.data,type}},hash);
    assert.equal(payload.channelId,"messages");
    assert.equal(payload.priority,"high");
    assert.deepEqual(payload.data, type==="support" ? {type} : {type,id:"chat_1"});
    assert.ok(!JSON.stringify(payload).includes("Private"));
  }
});

test("meeting alerts only reach the paired phone with a private reference and a limited lifetime",()=>{
  const id="ab".repeat(16);
  const reminder={...message,channelId:"reminders",ttl:75,data:{type:"meeting",id,code:"private"}};
  assert.deepEqual(usbMessage(reminder,hash,true),{to:"fixture",title:"Upcoming call",
    body:"Your scheduled meeting starts soon",data:{type:"meeting",id},ttl:75,
    channelId:"reminders",priority:"high",sound:"default"});
  assert.equal(usbMessage(reminder,"wrong"),null);
  assert.equal(usbMessage({...reminder,data:{type:"meeting",id:"ab".repeat(24)}},hash),null);
  assert.equal(usbMessage({...reminder,ttl:600},hash).ttl,300);
});

test("paired Android preview uses one data packet without plaintext, device keys or a second alert",()=>{
  const request={to:message.to,priority:"high",data:{type:"pm",id:"pc_1",localPreview:"true",at:"1797456000123",heading:"Demo",text:"secret",keys:{a:1}}};
  assert.equal(usbMessage(request,"wrong",true),null);
  assert.deepEqual(usbMessage(request,hash,true),{to:message.to,priority:"high",
    data:{type:"pm",id:"pc_1",localPreview:"true",at:"1797456000123",heading:"Demo"}});
  assert.equal(usbMessage(request,hash,false).body,"New message");
  assert.equal(usbMessage({...request,data:{...request.data,at:"invalid"}},hash,true),null);
});
