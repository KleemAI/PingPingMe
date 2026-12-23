// Run against a disposable local PostgreSQL database with the compiled app schema.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { setTimeout: wait } = require('node:timers/promises');

test('production signup, direct password recovery, optional enrollment and session revocation', { skip: !process.env.AUTH_TEST_DATABASE }, async t => {
  const url = new URL(process.env.AUTH_TEST_DATABASE);
  assert.equal(url.hostname, '127.0.0.1');
  assert.match(url.pathname, /^\/ppm_auth_qa[a-z0-9_]*$/);
  assert.equal(url.search, '');
  Object.assign(process.env, {
    DATABASE_URL: url.href, DB_SSL: 'false', DB_SYNC: 'false', SEED_DEMO: 'false', ALLOW_RESET: 'false',
    NODE_ENV: 'production', JWT_SECRET: randomBytes(32).toString('hex'), COOKIE_SECURE: 'true',
    EMAIL_VERIFICATION: 'true', EMAIL_DEV_CODES: 'true', AUTH_MAIL_PROVIDER: 'resend',
    P2P_RESEND_API_KEY: 'dummy', AUTH_RESEND_FROM: 'codes@example.invalid', REDIS_URL: '', P2P_SELLER_REVIEW: 'false',
    LIVEKIT_API_KEY: '', LIVEKIT_API_SECRET: '', TTS_URL: '', RATE_LIMIT_SCALE: '2',
  });
  const fetchOriginal = global.fetch, mails = [];
  let fail = false;
  global.fetch = async (endpoint, opts) => {
    assert.equal(endpoint, 'https://api.resend.com/emails');
    const body = JSON.parse(opts.body);
    assert.equal(body.to.length, 1);
    assert(body.to[0].endsWith('@example.invalid'));
    assert.equal(body.from, 'codes@example.invalid');
    assert(!/\d{6}/.test(body.subject));
    assert.equal(opts.redirect,'error');
    if (fail) return Response.json({}, {status:503});
    mails.push({subject:body.subject, code:body.text.match(/\b\d{6}\b/)[0]});
    return Response.json({id:'accepted'});
  };
  t.after(()=>{global.fetch=fetchOriginal});
  const { NestFactory } = require('@nestjs/core');
  const { AppModule } = require('../dist/app.module.js');
  const app = await NestFactory.create(AppModule, {logger:false,abortOnError:false});
  t.after(()=>app.close());
  app.setGlobalPrefix('api/v1');
  await app.listen(0, '127.0.0.1');
  const db = app.get(require('typeorm').DataSource);
  const base = await app.getUrl()+'/api/v1/auth/';
  const post = async (path, body, token) => {
    const r = await fetchOriginal(base+path,{method:body?'POST':'GET',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});
    const json=await r.json();
    assert(!('devCode' in json));
    if (json.accessToken) assert.match(r.headers.get('set-cookie'),/HttpOnly; Secure/i);
    return {status:r.status,data:json};
  };
  const rand=()=>randomBytes(12).toString('hex');
  const email=rand()+'@example.invalid', password=rand(), replacement=rand();
  const creds={email,password},signup={...creds,name:'Sample Customer'};
  fail=true;
  assert.equal((await post('signup',signup)).status,502);
  assert.equal(mails.length,0);
  fail=false;
  assert.equal((await post('login',creds)).status,403);
  assert.equal(mails.length,1);
  assert.equal((await post('signup',{...signup,password:rand()})).status,409);
  assert.equal((await post('resend-code',{email})).status,200);
  assert.equal(mails.length,1);
  const code=mails[0].code;
  assert.match(mails[0].subject,/Confirm/);
  const wrong=code==='000000'?'000001':'000000';
  assert.equal((await post('verify-email',{email,code:wrong})).status,400);
  const both=await Promise.all([1,2].map(()=>post('verify-email',{email,code})));
  assert.equal(both.filter(r=>r.status===200).length,1);
  const token=both.find(r=>r.status===200).data.accessToken;
  const second=(await post('login',creds)).data.accessToken;
  assert(token && second && token!==second);
  assert.equal((await post('me',null,token)).status,200);
  assert.equal((await post('recovery-email',{},token)).data.enabled,true);
  const request=()=>post('forgot-password',{email});
  const reset=code=>post('reset-password',{email,password:replacement,code});
  const unknown=await post('forgot-password',{email:rand()+'@example.invalid'});
  assert.deepEqual(await request(),unknown);
  for(let i=0;i<40&&mails.length<2;i++)await wait(50);
  assert.equal(mails.length,2);
  const recovery=mails[1].code;
  assert.match(mails[1].subject,/Reset/);
  assert.equal((await post('reset-password',{email,password:'x',code:recovery})).status,400);
  const attempts=await Promise.all([reset(recovery),reset(recovery)]);
  assert.equal(attempts.filter(r=>r.status===200).length,1);
  assert.equal((await reset(recovery)).status,400);
  for(const old of [token,second])assert.equal((await post('me',null,old)).status,401);
  assert.equal((await post('login',creds)).status,401);
  const third=(await post('login',{email,password:replacement})).data.accessToken;
  assert(third);
  // Simulate an older customer with no prior recovery enrollment and no signed-in browser.
  await db.query('update users set recovery_email=null where email=$1',[email]);
  await db.query("update email_codes set created_at=now()-interval '2 minutes' where user_id=(select id from users where email=$1)",[email]);
  assert.deepEqual(await request(),unknown);
  for(let i=0;i<40&&mails.length<3;i++)await wait(50);
  assert.equal(mails.length,3);
  assert.match(mails.at(-1).subject,/Reset/);
  const direct=mails.at(-1).code;
  const stored=async()=> (await db.query('select recovery_email from users where email=$1',[email]))[0].recovery_email;
  assert.equal(await stored(),null);
  const fresh=rand();
  const directReset=code=>post('reset-password',{email,password:fresh,code});
  assert.equal((await directReset(direct==='000000'?'000001':'000000')).status,400);
  assert.equal(await stored(),null);
  assert.equal((await directReset(direct)).status,200);
  assert.equal(await stored(),email);
  assert.equal((await directReset(direct)).status,400);
  assert.equal((await post('me',null,third)).status,401);
  const fourth=(await post('login',{email,password:fresh})).data.accessToken;
  assert(fourth);
  // Older mobile clients can still verify their email separately.
  await db.query('update users set recovery_email=null where email=$1',[email]);
  assert.equal((await post('recovery-email',{})).status,401);
  assert.equal((await post('recovery-email',{},fourth)).data.enabled,false);
  const enrollment=mails.at(-1).code;
  assert.match(mails.at(-1).subject,/Verify/);
  assert.equal((await reset(enrollment)).status,400);
  assert.equal((await post('recovery-email',{code:enrollment},fourth)).data.enabled,true);
  const other=rand()+'@example.invalid';
  const start=await post('signup',{...signup,email:other});
  assert.equal(start.status,201);
  assert.equal(start.data.needsVerification,true);
  assert(!start.data.accessToken);
  const c=mails.at(-1).code;
  const otherVerify=code=>post('verify-email',{email:other,code});
  for(let i=0;i<5;i++)assert.equal((await otherVerify(c==='000000'?'000001':'000000')).status,400);
  assert.equal((await otherVerify(c)).status,400);
  await db.query("update email_codes set created_at=now()-interval '2 minutes' where user_id=(select id from users where email=$1)",[other]);
  const before=mails.length;
  await Promise.all([1,2].map(()=>post('resend-code',{email:other})));
  assert.equal(mails.length,before+1);
  await db.query("update email_codes set expires_at=now()-interval '1 minute' where user_id=(select id from users where email=$1)",[other]);
  assert.equal((await otherVerify(mails.at(-1).code)).status,400);
  const u=await db.getRepository(require('../dist/database/entities').UserEntity).findOneByOrFail({email});
  const codes=app.get(require('../dist/auth/email-verification.service').EmailVerification);
  await codes.send(u,'todo');
  const todo=mails.at(-1).code;
  await assert.rejects(codes.check(u,todo,'signup'));
  await codes.check(u,todo,'todo');
  await assert.rejects(codes.check(u,todo,'todo'));
});

test('only eligible customer inboxes receive reset codes and public responses stay identical', async t => {
  const { AuthService } = require('../dist/auth/auth.service');
  const { env } = require('../dist/config/env');
  t.mock.getter(env,'emailVerification',()=>true);
  const email = 'customer@example.invalid';
  const customer = { email, role:'customer', active:true, emailVerified:true, recoveryEmail:null };
  let row;
  const sent = [];
  const manager = { findOne: async () => row };
  const codes = { send: async (u,purpose) => sent.push([u.email,purpose]) };
  const auth = new AuthService(null,{manager},codes);
  const request = async account => {
    row = account;
    const response = auth.requestReset(email);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(response,{ok:true,retryIn:60000});
  };
  for (const account of [null,{...customer,active:false},{...customer,recoveryEmail:'another@example.invalid'},
    ...['agent','admin','reseller'].map(role=>({...customer,role}))]) {
    await request(account);
    await assert.rejects(auth.resetPassword(email,'000000','sample-password'), e=>e.getStatus()===400);
  }
  assert.deepEqual(sent,[]);
  for (const account of [customer,{...customer,emailVerified:false},{...customer,recoveryEmail:email}]) {
    await request(account);
    assert.deepEqual(sent.shift(),[email,'reset']);
  }
});
