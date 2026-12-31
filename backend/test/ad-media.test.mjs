import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import ffmpeg from "ffmpeg-static";
import {inspectBytes,scanCampaign} from "../dist/advertising/media-safety.js";

test("Local media scanner handles a synthetic PNG and three seconds of MP4",async()=>{
  for(const [mime,args,frames] of [
    ["image/png",["-frames:v","1","-c:v","png","-f","image2pipe"],1],
    ["video/mp4",["-t","3","-c:v","libx264","-movflags","frag_keyframe+empty_moov","-f","mp4"],3]
  ]){
    const data=execFileSync(ffmpeg,["-loglevel","error","-f","lavfi","-i","color=c=blue:s=240x240:r=10",...args,"pipe:1"]);
    const result=await inspectBytes(data,mime);
    assert.equal(result.frames,frames);
    assert.deepEqual(result.reasons,[]);
  }
});
test("Malformed images and local destinations cannot pass inspection",async()=>{
  await assert.rejects(inspectBytes(Buffer.from("not an image"),"image/png"));
  const result=await scanCampaign({}, {campaign:{creatives:[{asset:{url:"https://127.0.0.1/test.jpg",mimeType:"image/jpeg"}}]}});
  assert.match(result.reasons.join(" "),/could not be verified/);
});

test("Ordinary graphics do not trigger personal or violent content warnings",async()=>{
  for(const [source,mime,args,expected] of [
    ["smptebars","image/png",["-frames:v","1","-c:v","png","-f","image2pipe"],1],
    ["testsrc2","video/mp4",["-t","3","-c:v","libx264","-movflags","frag_keyframe+empty_moov","-f","mp4"],3]
  ]){
    const bytes=execFileSync(ffmpeg,["-loglevel","error","-f","lavfi","-i",source+"=s=240x240:r=10",...args,"pipe:1"]);
    assert.deepEqual(await inspectBytes(bytes,mime),{frames:expected,reasons:[]});
  }
});
