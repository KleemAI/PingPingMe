import { test } from "node:test";
import assert from "node:assert/strict";
import { collectPolls, pollText, voteText } from "../mobile/src/shared/polls.ts";

const poll = {id:"p",authorId:"owner",createdAt:1,text:pollText(" When? ",[" Morning ","Night"])};
const initial = collectPolls([poll]).get("p");
const vote = (authorId,index,createdAt) => ({
  id:authorId+createdAt,authorId,createdAt,direction:authorId==="me"?"out":"in",replyTo:"p",text:voteText(initial,index)
});

test("validates and trims questions and options",()=>{
  assert.deepEqual(initial.options,["Morning","Night"]);
  assert.equal(initial.question,"When?");
  for(const options of [["a"],["a"," "],["a"," A"],["a","b\nc"],["a","b".repeat(81)],Array.from({length:11},(_,i)=>String(i))])
    assert.throws(()=>pollText("When?",options));
  assert.throws(()=>pollText(" ",["a","b"]));
  assert.equal(collectPolls([{...poll,text:"📊 Poll · When?\n• One"}]).size,0);
});

test("one choice per author, changed and withdrawn across devices",()=>{
  const rows=[poll,vote("me",0,2),vote("other",0,3),vote("me",1,4)];
  const result=collectPolls(rows.toReversed()).get("p");
  assert.equal(result.mine,1);
  assert.equal(result.total,2);
  assert.deepEqual(result.counts,[1,1]);
  rows.push({...vote("me",1,5),text:voteText(result,1)});
  const final=collectPolls(rows).get("p");
  assert.equal(final.mine,undefined);
  assert.deepEqual(final.counts,[1,0]);
});
test("counts only valid delivered replies to this poll",()=>{
  const invalid=[{deleted:true},{local:{}},{forwarded:true},{disappeared:true},{authorId:undefined},{replyTo:"another"},{attachments:[{}]},{text:"Other"}];
  assert.equal(collectPolls([poll,...invalid.map((extra,i)=>({...vote("other",0,i+2),...extra}))]).get("p").total,0);
  assert.equal(collectPolls([{...poll,deleted:true},vote("me",1,2)]).size,0);
});
