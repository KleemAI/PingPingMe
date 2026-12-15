import {test} from "node:test";
import assert from "node:assert/strict";
import {incomingMessages,alertTracker} from "../mobile/src/shared/messageAlerts.ts";

const state = {scope:"team",me:{id:"me"},db:{contacts:[{id:"c",name:"Test"}],conversations:[{id:"cv",contactId:"c"}],messages:[]}};
const message = (id,at,authorId="other")=>({id,createdAt:at,authorId});
const chat = {id:"p",with:{name:"Sender"},unread:1,messages:[message("a",1)]};
test("preview includes the sender, image, time and safe message content",()=>{
  function alert(extra){
    const pc={...chat,with:{...chat.with,id:"u",photo:"avatar"},messages:[{...message("b",2),text:"Hello\nthere",...extra}]};
    return incomingMessages(state,[pc],[]).get("pm:p");
  }
  assert.equal(alert({}).preview,"Hello there");
  assert.equal(alert({}).at,2);
  assert.equal(alert({}).photo,"avatar");
  assert.equal(alert({}).webPath,"/inbox/customer?p=u");
  assert.equal(alert({viewOnce:true}).preview,"View-once media");
  assert.equal(alert({e2e:{}}).preview,"Encrypted message");
  assert.equal(alert({text:"",attachments:[{mime:"audio/mp4"}]}).preview,"Voice message");
  const group={id:"g",name:"Friends",messages:[{...message("m",3),authorName:"Alex",text:"Hi"}]};
  assert.equal(incomingMessages(state,[],[group]).get("group:g").preview,"Alex: Hi");
});
test("no alerts for initial history, sends, or the open thread",()=>{
  const track=alertTracker();
  assert.equal(track(incomingMessages(state,[chat],[]),"/inbox"),undefined);
  const read = {...chat,messages:[message("b",2)]};
  assert.equal(track(incomingMessages(state,[read],[]),"/people/p"),undefined);
  assert.equal(track(incomingMessages(state,[read],[]),"/inbox"),undefined);
  assert.equal(track(incomingMessages(state,[{...chat,messages:[message("c",3,"me")]}],[]),"/inbox"),undefined);
});
test("equal unread totals and a different screen still alert once",()=>{
  const track=alertTracker();
  track(incomingMessages(state,[chat],[]),"/inbox");
  const next=incomingMessages(state,[{...chat,messages:[message("b",2)]}],[]);
  assert.equal(track(next,"/calls").path,"/people/p");
  assert.equal(track(next,"/inbox"),undefined);
  assert.equal(track(incomingMessages(state,[chat],[]),"/inbox"),undefined);
});
test("customer and group alerts skip blocks, notes, system messages and deleted messages",()=>{
  const track=alertTracker();
  track(new Map(),"/inbox");
  const m={...message("m",3),direction:"in",audience:"customer",conversationId:"cv"};
  const db={...state.db,messages:[m]};
  assert.equal(track(incomingMessages({...state,db},[],[]),"/inbox").path,"/chat/cv");
  const blocked={...db,contacts:[{...db.contacts[0],blockedAt:3}]};
  assert.equal(incomingMessages({...state,db:blocked},[],[]).size,0);
  assert.equal(incomingMessages({...state,db:{...db,messages:[{...m,audience:"internal"}]}},[],[]).size,0);
  for(const flags of [{system:true},{deleted:true},{call:{}}]) assert.equal(incomingMessages(state,[],[{id:"g",messages:[{...m,...flags}]}]).size,0);
  assert.equal(track(incomingMessages(state,[],[{id:"g",name:"Group",messages:[m]}]),"/inbox").path,"/people/group/g");
});

test("muting or archiving silences alerts without replay on restore",()=>{
  for (const pref of [{mutedUntil:10},{archived:true}]) {
    const track=alertTracker();
    track(new Map(),"/inbox");
    const alerts=(at,options)=>incomingMessages({...state,chatPrefs:{chats:[{kind:"pm",id:"p",...options}]}},[{...chat,id:"p",messages:[message(String(at),at)]}],[]);
    assert.equal(track(alerts(3,pref),"/inbox"),undefined);
    assert.equal(track(alerts(3,{}),"/inbox"),undefined);
    assert.equal(track(alerts(11,{mutedUntil:10}),"/inbox")?.id,"11");
  }
});
