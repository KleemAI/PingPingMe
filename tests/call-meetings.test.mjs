import {test} from "node:test";
import assert from "node:assert/strict";
import {meetingCode, meetingTime, qrRuns} from "../mobile/src/shared/meetings.ts";

test("meeting links accept a complete code and never pass arbitrary URL paths to the API",()=>{
  const token="3e".repeat(24);
  assert.equal(meetingCode("http://127.0.0.1:3000/meet#"+token),token);
  assert.equal(meetingCode("bizmsg://meeting?code="+token),token);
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