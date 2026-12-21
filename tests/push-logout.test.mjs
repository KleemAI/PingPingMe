import {test} from "node:test";
import assert from "node:assert/strict";
import {registerHooks} from "node:module";

const url="data:text/javascript,"+encodeURIComponent(`
let value=null;
export const storage={
  async set(_,v){value=v},async get(){return value},async remove(){value=null}
};
`);
const hook=registerHooks({resolve(name,context,next) {
  if(name==="./storage" && context.parentURL?.endsWith("/lib/pushToken.ts"))return {shortCircuit:true,url};
  return next(name,context);
}});
const {flushLogout,queueLogout,setLastPushToken}=await import("../mobile/src/lib/pushToken.ts");
const {storage}=await import(url);
hook.deregister();

test("legacy logout survives a 503 and retries on foreground",async t=>{
  await storage.set("bm_logout",JSON.stringify({server:"https://example.invalid",token:"first",push:null}));
  let attempts=0;
  t.mock.method(globalThis,"fetch",async()=>new Response(null,{status:++attempts===1?503:200}));
  await flushLogout();
  assert.ok(await storage.get());
  await flushLogout();
  assert.equal(await storage.get(),null);
  assert.equal(attempts,2);
});

test("a slow logout cannot erase another sign-out or unregister a reused token",async t=>{
  const seen=[];
  let release,started;
  const begin=new Promise(resolve=>{started=resolve});
  const gate=new Promise(resolve=>{release=resolve});
  t.mock.method(globalThis,"fetch",async (url,init)=>{
    assert.ok(url.endsWith("/auth/logout"));
    seen.push(init.headers.Authorization);
    if(seen.length===1){started();await gate}
    return new Response(null,{status:401});
  });
  setLastPushToken("reused");
  await queueLogout("https://example.invalid","old");
  setLastPushToken("reused");
  const first=flushLogout();
  await begin;
  setLastPushToken(null);
  await queueLogout("https://example.invalid","new");
  const second=flushLogout();
  release();
  await Promise.all([first,second]);
  assert.deepEqual(seen,["Bearer old","Bearer new"]);
  assert.equal(await storage.get(),null);
});
