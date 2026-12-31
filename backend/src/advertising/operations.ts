import type {Request,Response,NextFunction} from "express";
import {Logger} from "@nestjs/common";

const started=new Date().toISOString();
const routes=new Set(["decision","events","bids","change","checkout","stripe","traffic","feedback","preferences","feed","dashboard"]);
const stats=new Map<string,{requests:number;errors:number;slow:number;limited:number;maxMs:number;lastWarning:number}>();
const logger=new Logger("Advertising");
export function operations(){
  return {started,routes:Array.from(stats,([route,{lastWarning,...values}])=>({route,...values,lastWarning:lastWarning?new Date(lastWarning).toISOString():null}))};
}

// Never collect request bodies, user identifiers, raw URLs or payment data.
export function observeAds(req:Request,res:Response,next:NextFunction){
  res.setHeader("Cache-Control","private, no-store");
  const path=req.path.slice(1)||"dashboard";
  const key=routes.has(path)?path:"other";
  const start=performance.now();
  let complete=false;
  const finish=()=>{
    if(complete)return;
    complete=true;
    const ms=Math.ceil(performance.now()-start);
    const item=stats.get(key)??{requests:0,errors:0,slow:0,limited:0,maxMs:0,lastWarning:0};
    item.requests++;
    item.maxMs=Math.max(item.maxMs,ms);
    const slow=ms>(key==="bids"?15000:2000);
    const failed=res.statusCode>=500||!res.writableFinished;
    const limited=res.statusCode===429;
    if(failed)item.errors++;
    if(slow)item.slow++;
    if(limited)item.limited++;
    if((failed||slow||limited)&&Date.now()-item.lastWarning>=60000){
      item.lastWarning=Date.now();
      logger.warn({route:key,status:res.statusCode,durationMs:ms,failed,limited,slow});
    }
    stats.set(key,item);
  };
  res.once("finish",finish);
  res.once("close",finish);
  next();
}
