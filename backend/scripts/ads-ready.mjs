import {execFileSync} from "node:child_process";
import {resolve} from "node:path";
import assert from "node:assert/strict";

const url=new URL(process.env.ADS_TEST_DATABASE_URL);
assert(url.protocol==="postgresql:"&&url.hostname==="127.0.0.1"&&!url.search&&url.port,
  "Supply a disposable local PostgreSQL URL with explicit port");
const run=(...args)=>execFileSync(process.execPath,args,{stdio:"inherit",env:{...process.env,ADS_DIST:resolve("dist"),ZENAD_BILLING:"statement"}});
run("node_modules/typescript/bin/tsc","--pretty","false");
run("--test","test/advertising.test.mjs","test/ad-media.test.mjs","test/ad-operations.test.mjs");
run("--test","../tests/advertising.test.mjs");
run("scripts/ads-load.mjs","--recovery");
run("../mobile/node_modules/typescript/bin/tsc","-p","../mobile","--noEmit");
run("../node_modules/typescript/bin/tsc","-p","..","--noEmit");
console.log("Local checks passed. Live payments and production deployment remain pending.");
