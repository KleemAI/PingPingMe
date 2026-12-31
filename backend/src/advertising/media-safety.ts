import {spawn} from "node:child_process";
import {lookup} from "node:dns/promises";
import {existsSync} from "node:fs";
import {homedir} from "node:os";
import {resolve} from "node:path";
import {get} from "node:https";
import type {EntityManager} from "typeorm";
import {FileEntity} from "../database/entities";
import type {AdCampaign} from "../database/entities/advertising.entity";

const limit=20*1024*1024;
const runtime=resolve(homedir(),".cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe");
const script=resolve(__dirname,"../../scripts/ad-media.py");
type Scan={frames:number;reasons:string[]};
let busy=false;

// Only public HTTPS on the standard port. Pin the validated address and never follow redirects.
async function remote(value:string):Promise<Buffer>{
  const url=new URL(value);
  if(url.protocol!=="https:"||url.port||url.username||url.password||!url.hostname.includes("."))
    throw Error("Unsupported media URL");
  const {address}=await lookup(url.hostname,{family:4});
  if(require("ipaddr.js").parse(address).range()!=="unicast")throw Error("Non-public address");
  return new Promise((done,fail)=>{
    const req=get(url,{agent:false,family:4,lookup:(_h,_o,cb)=>cb(null,address,4)},res=>{
      if(res.statusCode!==200||Number(res.headers["content-length"])>limit){
        res.destroy();fail(Error("Media unavailable"));return;
      }
      const chunks:Buffer[]=[];
      let size=0;
      res.on("data",(chunk:Buffer)=>{
        size+=chunk.length;
        if(size>limit)res.destroy(Error("Oversize media"));
        else chunks.push(chunk);
      }).on("error",fail).on("end",()=>done(Buffer.concat(chunks)));
    });
    const timer=setTimeout(()=>req.destroy(Error("Media timeout")),8000);
    req.on("error",fail).on("close",()=>clearTimeout(timer));
  });
}

export function inspectBytes(bytes:Buffer,mime:string):Promise<Scan>{
  return new Promise((done,fail)=>{
    if(!bytes.length||bytes.length>limit)throw Error("Invalid size");
    const child=spawn(process.env.AD_MEDIA_PYTHON||(existsSync(runtime)?runtime:"python"),
      [script,mime],{windowsHide:true,timeout:30000,stdio:["pipe","pipe","ignore"]});
    let output="";
    child.on("error",fail);
    child.stdin.on("error",()=>{}).end(bytes);
    child.stdout.on("data",chunk=>output+=chunk);
    child.on("close",code=>{
      try{
        if(code!==0)throw Error("Media decode or local inference failed");
        const result=JSON.parse(output);
        if(!(result.frames>0)||!Array.isArray(result.reasons))throw Error("Invalid result");
        done(result);
      }catch(e){fail(e);}
    });
  });
}

export async function scanCampaign(em:EntityManager,row:Pick<AdCampaign,'campaign'>):Promise<Scan>{
  const reasons=new Set<string>();
  let frames=0;
  if(busy)return {frames,reasons:["Media scanner busy — manual review required"]};
  busy=true;
  const start=Date.now();
  try{
    for(const [index,creative] of row.campaign.creatives.entries()){
      if(Date.now()-start>25000){reasons.add("Remaining creatives require manual review");break;}
      const photo=row.campaign.product?.photoId;
      try{
        const bytes=photo?(await em.createQueryBuilder(FileEntity,"f").addSelect("f.data")
          .where("f.id = :photo AND f.size <= :limit",{photo,limit}).getOne())?.data:await remote(creative.asset.url);
        if(!bytes)throw Error("Missing file");
        const result=await inspectBytes(bytes,creative.asset.mimeType);
        frames+=result.frames;
        for(const reason of result.reasons)reasons.add("Creative "+(index+1)+": "+reason);
      }catch{reasons.add("Creative "+(index+1)+": media could not be verified — inspect manually");}
    }
    return {frames,reasons:[...reasons]};
  }finally{busy=false;}
}
