import {execFileSync} from "node:child_process";
import {mkdtempSync,unlinkSync,rmdirSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {Client} from "pg";
import assert from "node:assert/strict";

const tables=["ad_advertisers","ad_campaigns","ad_impressions","ad_conversions",
  "ad_payments","ad_preferences","ad_rates","ad_traffic"];

export async function drill(admin,db,url,name){
  assert.match(name,/^ads_test_[0-9a-f]{32}$/);
  assert.equal(url.hostname,"127.0.0.1");
  const restored=name+"_restore";
  const folder=mkdtempSync(join(tmpdir(),"ads-recovery-"));

  const run=(tool,args)=>execFileSync(join(process.env.PG_BIN||"",tool),
    ["-h",url.hostname,"-p",url.port,"-U",url.username,"-w",...args],
    {timeout:120000,windowsHide:true,env:{...process.env,PGPASSWORD:decodeURIComponent(url.password)}});
  await db.query(`UPDATE ad_advertisers SET "balanceMicros"=5000000 WHERE "userId"='synthetic';
    INSERT INTO ad_payments(id,"ownerId","amountMicros") VALUES('demo','synthetic',5000000);
    INSERT INTO ad_impressions(id,"campaignId","viewerId","costMicros",seen)
      SELECT 'demo',id,'viewer',5000,now() FROM ad_campaigns LIMIT 1;`);
  const archive=execFileSync(process.execPath,["scripts/ads-backup.mjs"],{
    encoding:"utf8",windowsHide:true,env:{...process.env,PGHOST:url.hostname,PGPORT:url.port,
      PGUSER:url.username,PGPASSWORD:decodeURIComponent(url.password),PGDATABASE:name,ADS_BACKUP_DIR:folder}
  }).trim();
  await admin.query("CREATE DATABASE "+restored);
  const copy=new Client({host:url.hostname,port:Number(url.port),user:url.username,password:decodeURIComponent(url.password),database:restored});
  try{
    run("pg_restore",["--single-transaction","--no-owner","--no-acl","-d",restored,archive]);
    await copy.connect();
    for(const table of tables){
      const sql="SELECT to_jsonb(t)::text AS row FROM "+table+" t ORDER BY 1";
      assert.deepEqual((await copy.query(sql)).rows,await db.query(sql),table);
    }
    console.log("Backup restored and verified:",tables.length,"tables");
  }finally{
    await copy.end();
    await admin.query("DROP DATABASE "+restored);
    unlinkSync(archive);
    rmdirSync(folder);
  }
}
