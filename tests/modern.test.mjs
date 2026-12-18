import { readFile } from "node:fs/promises";
import { test } from "node:test";
import assert from "node:assert/strict";
import palette from "../mobile/src/shared/palette.json" with { type: "json" };
import { callDeletion, callDirectory, callRows } from "../mobile/src/shared/calls.ts";

test("call deletion distinguishes personal, group and mixed selections from messages", () => {
  const entry = {call:{media:"audio"}};
  const group = {system:true, call:{media:"video"}};
  assert.equal(callDeletion([{text:"hello"}]), null);
  assert.equal(callDeletion([entry]).title, "Delete call entry?");
  assert.equal(callDeletion([entry,group]).title, "Delete 2 call entries?");
  assert.equal(callDeletion([group,{text:"hello"}]).title, "Delete 2 items?");
  assert.match(callDeletion([group]).description, /Calls list/);
});
import { arrange, chatTabs, countInboxes, hasUnread, indexPrefs, liveTab, unreadChats } from "../mobile/src/shared/chatList.ts";

test("manual unread marks match filters and folder badges across chat types", () => {
  const rows = ["conv", "pm", "group"].map(kind => ({ kind, id: "same", unread: 0 }));
  const ix = indexPrefs({ chats: rows.map(row => ({ ...row, unread: true, folders: ["work"] })) });
  for (const row of rows) {
    assert.equal(hasUnread(ix, row.kind, row), true);
    assert.equal(hasUnread(indexPrefs(null), row.kind, row), false);
  }
  const db = {
    contacts: [{id: "c", type: "customer"}, {id: "b", type: "business"}, {id: "x", type: "business", blockedAt: 1}],
    conversations: [{...rows[0], contactId: "c"}, {id: "2", contactId: "b", unread: 4}, {id: "3", contactId: "x", unread: 2}],
  };
  rows[2].unread = 5;
  assert.equal(unreadChats(rows, ix, "work", r => r, r => r.unread), 3);
  assert.equal(unreadChats(rows, ix, "other", r => r, r => r.unread), 0);
  assert.deepEqual(countInboxes(ix, db, [{...rows[1], messages: [{}]}], [rows[2]]), {chats: 2, customer: 1, business: 1});
  assert.deepEqual(countInboxes(ix, db, [{...rows[1], messages: []}], []), {chats: 0, customer: 1, business: 1});
});

test("folder pins respect chat type and deleted folders fall back to All", () => {
  const rows = ["pm", "conv", "group"].map((kind, at) => ({kind, id: "same", at}));
  const ix = indexPrefs({folders: [{id: "work"}], chats: [{...rows[0], pinnedAt: 1, folders: ["work"]}, {...rows[2], folders: ["work"]}]});
  assert.deepEqual(arrange(rows, ix, liveTab(ix, "work"), r => r, r => r.at), [rows[0], rows[2]]);
  assert.equal(hasUnread(ix, "conv", {...rows[1], unread: 0}), false);
  assert.equal(liveTab(indexPrefs(null), "work"), "all");
});

function luminance(hex) {
  const channels = hex.slice(1).match(/../g).map(n => parseInt(n, 16) / 255)
    .map(n => n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4);
  return channels.reduce((sum, n, i) => sum + n * [0.2126, 0.7152, 0.0722][i], 0);
}

for (const [mode, colors] of Object.entries(palette)) {
  test(mode + " text, bubbles and button labels meet contrast requirements", () => {
    for (const [a, b] of [["text", "card"], ["text", "screen"], ["text", "bubbleIn"],
      ["text", "bubbleOut"], ["text", "bubbleReseller"], ["text", "input"],
      ["text", "accentSoft"], ["noteText", "note"], ["text", "note"], ["muted", "card"], ["muted", "screen"], ["accentStrong", "card"],
      ["primary", "onPrimary"], ["accent", "white"]]) {
      const x = luminance(colors[a]), y = luminance(colors[b] ?? "#FFFFFF");
      assert.ok((Math.max(x, y) + .05) / (Math.min(x, y) + .05) >= 4.5, a + "/" + b);
    }
  });
}

test("dark panel labels remain readable over the brightest gradient stops", () => {
  const { backdrop, surface, text, muted, accentStrong } = palette.dark;
  const [, opacity] = surface.match(/^rgba\(255,255,255,([\d.]+)\)$/);
  const stops = backdrop.match(/#[0-9a-f]{6}/gi);
  assert.ok(stops.length >= 2);
  for (const stop of stops) {
    // Composite the white surface tint and the brightest point of its sheen.
    const alpha = 1 - (1 - Number(opacity)) * (1 - 0.04);
    const panel = "#" + stop.slice(1).match(/../g).map(channel =>
      Math.round(parseInt(channel, 16) * (1 - alpha) + 255 * alpha).toString(16).padStart(2, "0")
    ).join("");
    for (const label of [text, muted, accentStrong]) {
      assert.ok((luminance(label) + .05) / (luminance(panel) + .05) >= 4.5, label + "/" + panel);
    }
  }
});

test("call directory respects blocked peers, announcement permissions and deleted logs", () => {
  const log = { media: "audio", outcome: "completed", durationMs: 65000 };
  const peer = { id: "thread", with: { name: "Alice", id: "user" },
    messages: [{ call: log, createdAt: 1 }, { call: log, createdAt: 3, deleted: true }] };
  const group = { id: "group", name: "Studio", canSend: true, messages: [{ call: log, createdAt: 2 }] };
  const rows = callDirectory([peer, { ...peer, blocked: true }], [group, { ...group, announcement: true }, { ...group, canSend: false }]);
  assert.deepEqual(rows.map(r => r.id), ["group", "thread"]);
  assert.equal(rows[1].target.userId, "user");
  assert.equal(rows[1].subtitle, "Voice · 1:05");
  assert.deepEqual(callDirectory(null, []), []);
});

import { indexMessages } from "../mobile/src/shared/inbox.ts";
test("previews skip reseller-only messages and retain failed send signals", () => {
  const { latest, failedIds } = indexMessages([
    { conversationId: "c", audience: "customer", status: "failed" },
    { conversationId: "c", audience: "reseller", status: "sent" },
  ]);
  assert.equal(latest.get("c").audience, "customer");
  assert.equal(failedIds.has("c"), true);
});

test("served Office controls match the editor sources", async () => {
  for (const name of ["pdf", "scan", "sheet"]) {
    const html = folder => readFile(new URL("../" + folder + "/" + name + ".html", import.meta.url), "utf8");
    const [source, served] = await Promise.all([html("office-editor/src"), html("backend/public/office")]);
    assert.ok(source.replaceAll("\r\n", "\n") === served.replaceAll("\r\n", "\n"), name + " controls out of sync");
  }
});

test("archived chats keep folder membership but only appear in Archived",()=>{
  const row={kind:"pm",id:"one",at:10,unread:1};
  const ix=indexPrefs({folders:[{id:"work",name:"Work"}],chats:[{...row,archived:true,folders:["work"]}]});
  for(const tab of ["all","work","archived"]) {
    const n=tab==="archived"?1:0;
    assert.equal(arrange([row],ix,tab,x=>x,x=>x.at).length,n);
    assert.equal(unreadChats([row],ix,tab,x=>x,x=>x.unread),n);
  }
  assert.equal(liveTab(indexPrefs(null),"archived"),"all");
});

import { customerFilters, moreFilters } from "../mobile/src/shared/customerFilters.ts";

test("customer filters classify visible chats and support without exposing agent details",()=>{
  const state={me:{id:"self"},supportFilter:{status:"open",assigned:false},messages:[{direction:"in"}]};
  const peer={id:"a",with:{id:"contact",role:"customer"},messages:[{authorId:"self"}]};
  const pm={kind:"pm",id:"a"}, support={kind:"conv",id:"support"};
  const matches=customerFilters(state,[peer],[],new Set(["pm:contact"]));
  for(const key of ["Personal","Open","Mine","Unanswered","Failed sends"]) assert.ok(matches(pm,key),key);
  for(const key of ["Support","Open","Unassigned","Mine","Unanswered"]) assert.ok(matches(support,key),key);
  assert.ok(!matches(pm,"Unassigned") && !matches(support,"Customers") && !matches(support,"Business"));
  assert.ok(!matches({kind:"conv",id:"other"},"Business"));
  for (const [status,label] of [["waiting_customer","Waiting on customer"],["waiting_reseller","Waiting on reseller"],["resolved","Resolved"]]) {
    const match=customerFilters({...state,supportFilter:{status,assigned:true}},[],[],new Set());
    assert.ok(match(support,label) && !match(support,"Unassigned") && !match(support,"Open"));
  }
});

test("account roles never create categories or populate a custom folder", () => {
  const chats = ["customer","customer","admin","reseller"].map((role,i)=>({
    id:String(i), with:{id:"user"+i,role}, messages:[]
  }));
  const match=customerFilters({me:{id:"self"},messages:[]},chats,[],new Set());
  const refs=chats.map(({id})=>({kind:"pm",id}));
  for(const ref of refs) {
    assert.ok(match(ref,"Personal"));
    assert.ok(!match(ref,"Customers") && !match(ref,"Business"));
  }
  assert.deepEqual(chatTabs(indexPrefs(null)).map(t=>t.name),["All"]);
  for (const name of ["Customers","Business"]) {
    const ix=indexPrefs({folders:[{id:"custom",name}],chats:[{...refs[1],folders:["custom"]}]});
    assert.deepEqual(arrange(refs,ix,"custom",r=>r,()=>1),[refs[1]]);
    assert.equal(unreadChats(refs,ix,"custom",r=>r,()=>1),1);
  }
});

test("Customer More filters shows only Open, Mine and Blocked", () => {
  assert.deepEqual(moreFilters, ["Open", "Mine", "Blocked"]);
});

test("Draft text stays scoped to its account, chat and permitted audience", async () => {
  const { saveDraft, readDraft } = await import("../mobile/src/shared/chatList.ts");
  const modes = [{id:"customer"}, {id:"internal"}];
  const key = JSON.stringify(["team1","conv:1"]);
  saveDraft(key, "private note", "internal");
  assert.equal(readDraft(JSON.stringify(["team2","conv:1"]), modes), undefined);
  assert.equal(readDraft(JSON.stringify(["team1","conv:2"]), modes), undefined);
  assert.equal(readDraft(key, [modes[0]]), undefined);
  assert.deepEqual(readDraft(key, modes), {text:"private note",modeId:"internal"});
  saveDraft(key, "", "internal");
  assert.equal(readDraft(key, modes), undefined);
});

test("history keeps both directions with repeated calls to one contact", () => {
  const call = { media:"audio", durationMs:65000, outcome:"completed" };
  const peer = { id:"t", with:{id:"b",name:"B"}, messages:[
    {authorId:"a", createdAt:2, call:{...call,callId:"out"}},
    {authorId:"b", createdAt:3, call:{...call,callId:"in",outcome:"no_answer"}},
    {authorId:"b", createdAt:4, call:{...call,callId:"gone"},deleted:true},
    {authorId:"a", createdAt:1, call:{...call,callId:"earlier",media:"video"}},
  ]};
  const rows = tab => callDirectory([peer,{...peer,blocked:true}],[],"a",tab);
  assert.deepEqual(rows("All").map(x=>x.key),["in","out","earlier"]);
  assert.equal(rows("Incoming")[0].subtitle,"Incoming · Voice · Missed");
  assert.deepEqual(rows("Outgoing").map(x=>x.key),["out","earlier"]);
  assert.equal(callDirectory([peer],[],"b","Incoming")[0].key,"out");
  assert.equal(rows("Contacts").length,1);
  assert.deepEqual(rows("Missed").map(x=>x.key),["in"]);
  const today = new Date(2026,11,15,9);
  const calls = rows("All").map((row,i)=>({...row,at:today.getTime()-(i===2?86400000:i*60000)}));
  assert.deepEqual(callRows(calls,"b",today).map(x=>x.heading),["Today","","Yesterday"]);
  assert.equal(callRows(calls,"missing",today).length,0);
});

test("chat list distinguishes media and hides private draft contents", async () => {
  const { attachmentLabel, saveDraft, draftLabel, watchDrafts } = await import("../mobile/src/shared/chatList.ts");
  assert.equal(attachmentLabel([{mime:"audio/mp4", name:"voice-101.m4a"}]),"Voice note");
  assert.equal(attachmentLabel([{mime:"image/png", name:"private.png"}]),"Photo");
  let changes = 0;
  const unsubscribe = watchDrafts(()=>changes++);
  saveDraft("preview", "secret", "internal");
  assert.equal(draftLabel("preview"), "Note draft");
  saveDraft("preview", "secret 2", "internal");
  saveDraft("preview", "", "internal");
  assert.equal(draftLabel("preview"), "");
  unsubscribe();
  assert.equal(changes,2);
});

test("contact picker respects blocks, separates team contacts and supports phone searches", async () => {
  const { contactChoices } = await import("../mobile/src/shared/contactPicker.ts");
  const peer = {id:"bob", name:"Bob", username:"bob42"};
  const chats = [{id:"thread",with:peer},{id:"hidden",with:{id:"blocked",name:"Other"},blocked:true}];
  const db = {contacts:[{id:"ct",name:"Alex",phone:"+91 555-1423",type:"customer"}],conversations:[{id:"conv",contactId:"ct"}]};
  assert.deepEqual(contactChoices(chats).map(c=>c.name),["Bob"]);
  assert.deepEqual(contactChoices(chats,db,[peer,chats[1].with]).map(c=>c.name),["Alex","Bob"]);
  assert.equal(contactChoices(chats,db,null,"55514")[0].conversationId,"conv");
  assert.equal(contactChoices(chats,undefined,null,"@bob")[0].chatId,"thread");
});

test("unanswered incoming calls are highlighted in All and appear in Missed only for the recipient", () => {
  const outcomes = ["declined","cancelled","busy","no_answer","missed","completed","failed"];
  const messages = outcomes.map((outcome,i)=>({authorId:"a", createdAt:100-i,
    call:{callId:outcome,media:i%2?"audio":"video",durationMs:0,outcome}}));
  const rows = (me,tab) => callDirectory([{id:"t",with:{id:me==="a"?"b":"a",name:"Peer"},messages}],[],me,tab);
  for (const tab of ["All","Incoming","Missed"]) {
    const incoming = rows("b",tab);
    assert.deepEqual(incoming.filter(row=>row.missed).map(row=>row.key),outcomes.slice(0,5));
    assert.equal(incoming[0].subtitle,"Incoming · Video · Missed");
  }
  assert.equal(rows("b","Missed").length,5);
  assert.deepEqual(rows("a","Missed"),[]);
  assert.equal(rows("a","All")[0].subtitle,"Outgoing · Video · Declined");
  assert.equal(rows("a","Outgoing")[4].subtitle,"Outgoing · Video · No answer");
});

test("customer picker loads every page and keeps one row per eligible account", async () => {
  const { contactChoices, loadDirectory } = await import("../mobile/src/shared/contactPicker.ts");
  const a = {id:"a",name:"Alice",username:"alice41"};
  const b = {id:"b",name:"Bob"};
  const pages = [{people:[b],nextOffset:1},{people:[a,b],nextOffset:null}];
  const people = await loadDirectory(async offset=>Response.json(pages[offset]),new AbortController().signal);
  const chats = [{id:"old",with:b},{id:"inactive",with:{id:"c",name:"Carol"}}];
  const list = contactChoices(chats,undefined,people,"",true);
  assert.deepEqual(list.map(c=>c.name),["Alice","Bob"]);
  assert.equal(list[1].chatId,"old");
  assert.equal(contactChoices(chats,undefined,people,"@ALICE",true)[0].person.id,"a");
  assert.deepEqual(contactChoices(chats,undefined,[],"",true),[]);
});

test("Private Chats keep one entry per account, independent of team channels and names",async()=>{
  const {teamInbox,contactChoices,directSearch}=await import("../mobile/src/shared/contactPicker.ts");
  for(const f of ["all","unread"]) assert.equal(teamInbox("all",f,"","all"),false);
  assert.equal(teamInbox("all","all","Rahul","all"),false);
  assert.equal(teamInbox("all","all","Rahul","business"),true);
  assert.equal(teamInbox("customer","all","","all"),true);
  const peer={id:"u1",name:"Rahul",role:"customer"};
  const chats=[{id:"private",with:peer}];
  const db={directOnly:true,customers:[{...peer,active:true,contactId:"ct"}],
    contacts:[{id:"ct",type:"customer",name:"Rahul",phone:"+91 555 123"},
      {id:"other",type:"customer",name:"Rahul",phone:"555999"}],
    conversations:["web","whatsapp"].map(id=>({id,contactId:"ct"}))};
  assert.deepEqual(contactChoices(chats,db,[peer]).map(c=>c.chatId),["private"]);
  assert.equal(contactChoices(chats,db,[{...peer,id:"another"}]).length,2);
  assert.equal(directSearch(chats,db,"555123",[])[0].target.chatId,"private");
  assert.equal(directSearch([],db,"555123",[])[0].target.userId,"u1");
  assert.deepEqual(directSearch(chats,db,"Rahul",[{type:"personal",id:"private",target:{userId:"u1"}}]),[]);
  assert.deepEqual(directSearch(chats,db,"555999",[]),[]);
});
