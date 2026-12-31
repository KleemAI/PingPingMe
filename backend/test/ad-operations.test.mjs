import {test} from "node:test";
import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import {observeAds,operations} from "../dist/advertising/operations.js";
import {AdvertisingController} from "../dist/advertising/advertising.controller.js";
import {RateLimiter} from "../dist/security/rate-limiter.service.js";

test("Private ad responses, bounded metrics and no duplicate finish events",()=>{
  for(const statusCode of [200,429,503]){
    const res=Object.assign(new EventEmitter(),{statusCode,writableFinished:true,
      setHeader:(name,value)=>assert.deepEqual([name,value],["Cache-Control","private, no-store"])});
    observeAds({path:"/secret-test-value"},res,()=>{res.emit("finish");res.emit("close")});
  }
  const result=operations();
  assert(!JSON.stringify(result).includes("secret-test-value"));
  const row=result.routes.find(r=>r.route==="other");
  assert.deepEqual([row.requests,row.errors,row.limited],[3,1,1]);
  assert.ok(row.lastWarning);
});
test("Submission and checkout limits are independent and account scoped",async()=>{
  const limiter=new RateLimiter({ready:false});
  const mock={bid:()=>true,checkout:()=>true};
  const controller=new AdvertisingController(mock,mock,limiter);
  try{
    for(const [method,n] of [["bid",10],["checkout",5]]){
      for(let i=0;i<n;i++)assert(await controller[method]({id:"one"},{}));
      await assert.rejects(controller[method]({id:"one"},{}),e=>e.getStatus()===429);
      assert(await controller[method]({id:"two"},{}));
    }
  }finally{limiter.onModuleDestroy()}
});
