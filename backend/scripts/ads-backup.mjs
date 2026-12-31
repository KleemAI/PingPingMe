// Uses standard libpq connection settings. Never pass a password on the command line.
import {execFileSync} from "node:child_process";
import {closeSync,openSync,renameSync,unlinkSync} from "node:fs";
import {resolve,join} from "node:path";
import {randomUUID} from "node:crypto";
import assert from "node:assert/strict";

const {PGHOST,PGDATABASE,PGUSER,PG_BIN,ADS_BACKUP_DIR}=process.env;
assert(PGHOST&&PGDATABASE&&PGUSER&&ADS_BACKUP_DIR,"Specify PGHOST, PGDATABASE, PGUSER and ADS_BACKUP_DIR");
if(!["localhost","127.0.0.1","::1"].includes(PGHOST))
  assert(process.env.PGSSLMODE==="verify-full","Use verified TLS for remote backup");
const dir=resolve(ADS_BACKUP_DIR);
const archive=join(dir,"advertising-"+Date.now()+"-"+randomUUID()+".dump");
const partial=archive+".partial";
const tables=["ad_advertisers","ad_campaigns","ad_impressions","ad_conversions","ad_payments","ad_preferences","ad_rates","ad_traffic"];
const fd=openSync(partial,"wx",0o600);
try{
  try{
    execFileSync(join(PG_BIN||"","pg_dump"),["-w","-Fc","--strict-names",...tables.flatMap(t=>["-t","public."+t])],
      {stdio:["ignore",fd,"inherit"],windowsHide:true});
  }finally{closeSync(fd)}
  execFileSync(join(PG_BIN||"","pg_restore"),["--list",partial],{stdio:"ignore",windowsHide:true});
  renameSync(partial,archive);
  console.log(archive);
}catch(error){unlinkSync(partial);throw error}

