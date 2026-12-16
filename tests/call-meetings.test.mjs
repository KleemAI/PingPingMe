import {test} from "node:test";
import assert from "node:assert/strict";
import {reminderStatus,inviteTargets,sendInvitations,meetingInvite, meetingStart, localMeetingDate, meetingParts, meetingCode, meetingTime, qrRuns} from "../mobile/src/shared/meetings.ts";

test("meeting links accept a complete code and never pass arbitrary URL paths to the API",()=>{
  const token="3e".repeat(24);
  assert.equal(meetingCode("http://127.0.0.1:3000/meet#"+token),token);
  assert.equal(meetingCode("bizmsg://meeting?code="+token),token);
  const url="http://127.0.0.1:3000/meet#"+token;
  assert.deepEqual(meetingParts("Join "+url+"."),["Join ",url,"."]);
  assert.deepEqual(meetingParts(url+"a"),[url+"a"]);
  assert.equal(meetingCode(token+"/join"),"");
  assert.equal(meetingCode(token.slice(1)),"");
});
test("local meeting times reject invalid dates and past dates",()=>{
  assert.equal(meetingTime(""),undefined);
  assert.throws(()=>meetingTime("2040-02-31 23:00"));
  assert.throws(()=>meetingTime("2000-12-01 10:20"));
  assert.equal(meetingTime("2040-09-08 12:15"),new Date(2040,8,8,12,15).getTime());
});
test("QR runs preserve the quiet zone and row boundaries",()=>{
  const code=qrRuns("1".repeat(22)+"0".repeat(419));
  assert.equal(code.size,29);
  assert.deepEqual(code.runs,[{x:4,y:4,length:21},{x:4,y:5,length:1}]);
});
test("call pickers use local dates and require a complete schedule",()=>{
  assert.equal(localMeetingDate(new Date(2040,0,2,0,5)), "2040-01-02");
  assert.equal(meetingStart("",""),undefined);
  assert.throws(()=>meetingStart("2040-01-02",""),/start time/);
  assert.throws(()=>meetingStart("","09:45"),/date/);
  assert.equal(meetingStart("2040-01-02","00:05"), +new Date(2040,0,2,0,5));
  assert.equal(meetingStart("2040-01-02","15:30"), +new Date(2040,0,2,15,30));
});

test("shared invitations preserve the complete call link and local start time",()=>{
  const url="http://127.0.0.1:3000/meet#"+"ad".repeat(24);
  const starts=Date.now();
  const invite=meetingInvite({title:"Planning", starts, url, qr:"private"});
  assert.deepEqual(invite,{title:"Planning",text:"Planning · "+new Date(starts).toLocaleString(),url});
  assert.equal(meetingCode(invite.text+"\n"+invite.url),"ad".repeat(24));
});

test("internal sharing respects recipients, admin-only announcements, and retries",async()=>{
  const peer={id:"p",name:"Alice",username:"alice9"};
  const group={id:"g",name:"Work",members:[peer],canSend:true};
  const chats=[{with:peer},{with:{id:"blocked",name:"No"},blocked:true}];
  const groups=[group,{...group,id:"closed",canSend:false},{...group,id:"announce",announcement:true},{...group,id:"orphan",announcement:true}];
  const communities=[{name:"Local",admin:true,announcementGroupId:"announce"}];
  const targets=inviteTargets("me",chats,groups,communities,[peer,{id:"me"},{id:"blocked"}],"");
  assert.deepEqual(targets.map(t=>t.kind),["Users","Groups","Communities"]);
  assert.deepEqual(targets[2].to,{groupId:"announce"});
  assert.equal(inviteTargets("me",[],groups,[{...communities[0],admin:false}],[],"Local").length,0);
  assert.equal(inviteTargets("me",chats,groups,communities,[],"@alice9").length,1);
  const sent=[];
  const failed=await sendInvitations(targets,"test",async()=>({cipher:"encrypted"}),async(type,data)=>{
    if(data.groupId==="g")throw Error("no access");
    sent.push([type,data]);
  });
  assert.deepEqual(failed,[targets[1]]);
  assert.deepEqual(sent.map(([type])=>type),["pm.send","group.send"]);
  assert.ok(sent.every(([,data])=>data.e2e && !data.text));
});

test("upcoming guest invitations offer reminders and distinguish hosts and past calls",()=>{
  const meeting={starts:200,host:false,subscribed:false};
  assert.equal(reminderStatus(meeting,100).button,"Remind me");
  assert.equal(reminderStatus({...meeting,subscribed:true},100).button,"Cancel reminder");
  assert.equal(reminderStatus({...meeting,host:true},100).button,undefined);
  assert.equal(reminderStatus(meeting,200).button,undefined);
});
