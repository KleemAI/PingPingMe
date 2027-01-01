// Run after compiling the backend. All people, push delivery and room tokens are simulated.
const test = require("node:test");
const assert = require("node:assert/strict");
const { CallsService } = require("../dist/calls/calls.service");
const { CallEntity, CallParticipantEntity, UserEntity } = require("../dist/database/entities");

function fixture() {
  const people = ["one", "two", "three", "four"].map(id => ({ id, name: id, role: "customer", active: true }));
  const [host, peer, guest] = people;
  const call = { id: "sim", state: "active", kind: "personal", media: "audio", createdBy: host.id,
    createdAt: 10, answeredAt: 20, maxParticipants: 2, groupId: null, personalChatId: "private" };
  const parts = people.slice(0, 2).map(({id}, i) => ({ id: 'part-'+id, userId: id, callId: call.id, rung: true,
    state: "accepted", sessionId: id, joinedAt: i ? 20 : 10 }));
  const em = {
    snapshots: 0, devices: [],
    createQueryBuilder: () => ({
      leftJoinAndMapMany(){return this}, where(){return this}, orderBy(){return this},
      leftJoinAndMapOne(){this.devices=true;return this}, select(){return this},
      async getOne(){
        em.snapshots++;
        return {...call, parts: parts.map(p => this.devices
          ? {...p, device: em.devices.find(d => d.id === p.sessionId && d.userId === p.userId)} : p)};
      },
    }),
    update: async (entity,id,fields) => Object.assign(entity === CallEntity ? call : parts.find(p => p.id === id), fields),
    findOne: async (entity, {where}) => entity === CallEntity ? call : parts.find(p => p.userId === where.userId),
    findOneBy: async (_, {id}) => people.find(p => p.id === id),
    find: async entity => entity === UserEntity ? people : parts,
    create: (_, data) => data,
    save: async row => { if (row.userId && !parts.includes(row)) parts.push(row); },
    count: async entity => entity === CallParticipantEntity ? parts.filter(p => p.state === "accepted").length : 0,
    query: async () => [],
  };
  const notices = [];
  const tx = { em, onlyUsers() {}, onlyGroup() {}, afterCommit() {} };
  const service = new CallsService({ manager: em, write: (user, fn) => fn({...tx, user}) }, {},
    { notify: (_, ids) => notices.push(...ids) }, { take: async () => {} });
  service.joinFor = async (_, sid, room) => ({room, identity: sid});
  const invite = (target = guest.id, session = host.id) => service.invite(host, session, call.id, target);
  return { service, call, parts, host, peer, guest, invite, notices, em, tx };
}

test("answer reads participants once and notifies each side only after commit", async () => {
  const { service, call, parts, host, peer, em, tx } = fixture();
  call.state = "ringing";
  call.answeredAt = null;
  Object.assign(parts[1], { state: "ringing", enteredAt: Date.now(), sessionId: null, joinedAt: null });
  const jobs = [], updates = [];
  tx.afterCommit = job => jobs.push(job);
  service.push.send = async () => {};
  service.limiter.refund = async () => {};
  service.alerts.emit = (id, event, data) => updates.push([id, event, data.call.peer.id]);
  const result = await service.accept(peer, peer.id, call.id, "localhost");
  assert.equal(result.call.state, "active");
  assert.equal(result.call.peer.id, host.id);
  assert.equal(updates.length, 0);
  for (const job of jobs) await job();
  assert.equal(em.snapshots, 1);
  assert.deepEqual(updates, [[host.id, "call:update", peer.id], [peer.id, "call:update", host.id]]);
});

test("adding a person keeps the existing room, hides the chat and allows independent leave", async () => {
  const { service, call, parts, host, guest, invite, notices } = fixture();
  await invite();
  assert.deepEqual(notices, [guest.id]);
  const ringing = await service.get(guest, call.id);
  assert.equal(ringing.kind, "group");
  assert.equal(ringing.personalChatId, undefined);
  assert.deepEqual(ringing.participants.map(p => p.userId), [guest.id]);
  assert.ok(ringing.ringStartedAt > call.createdAt);
  const answer = await service.accept(guest, guest.id, call.id, "localhost");
  assert.equal(answer.join.room, call.id);
  assert.equal(parts.filter(p => p.state === "accepted").length, 3);
  await service.leave(host, call.id);
  await assert.rejects(service.end(host, call.id));
  assert.equal(call.state, "active");
  assert.equal(parts.filter(p => p.state === "accepted").length, 2);
});

test("a declined or expired invite does not end the call or allow a stale join", async () => {
  const { service, guest, call, parts, invite, tx } = fixture();
  await invite();
  await service.decline(guest, call.id);
  assert.equal(call.state, "active");
  await assert.rejects(service.join(guest, guest.id, call.id, "localhost"));
  await invite();
  parts[2].enteredAt = 1;
  await invite("four");
  await service.ringOut(tx, call.id);
  assert.equal(parts[2].state, "missed");
  assert.equal(parts[3].state, "ringing");
  assert.equal(call.state, "active");
});

test("reject duplicate invites, wrong device, blocked accounts, outsiders and ended calls", async () => {
  const { call, invite, em, peer, notices, service } = fixture();
  await assert.rejects(invite(peer.id));
  await assert.rejects(invite("three", "other-session"));
  em.query = async () => [{}];
  await assert.rejects(invite());
  em.query = async () => [];
  call.groupId = "group";
  call.kind = "group";
  call.maxParticipants = 8;
  service.isMember = async (_, __, id) => id !== "three";
  await assert.rejects(invite());
  call.state = "ended";
  await assert.rejects(invite());
  assert.deepEqual(notices, []);
});

test("group members can be rung again without opening the room to outsiders", async () => {
  const { call, invite, service, guest, notices } = fixture();
  Object.assign(call, {kind:"group", groupId:"g", maxParticipants:3});
  service.isMember = async () => true;
  await invite();
  assert.deepEqual(notices, [guest.id]);
  await assert.rejects(invite("four"), err => err.getStatus() === 409 && err.getResponse().error === "Call is full");
});

test("no invitation before answer or to someone already busy", async () => {
  const { call, invite, service, notices } = fixture();
  call.state = "ringing";
  await assert.rejects(invite());
  call.state = "active";
  service.inCall = async () => true;
  await assert.rejects(invite());
  assert.deepEqual(notices, []);
});

test("only participating devices can fetch media envelopes and only the creator can seed", async () => {
  const { call, host, peer, guest, em, service, parts } = fixture();
  const devices = [host,peer].map((p,i)=>({
    id:p.id, userId:p.id, e2eKey:Buffer.alloc(32,i+1).toString("base64"), expiresAt:Date.now()+60000,
  }));
  const blob = Buffer.alloc(72,4).toString("base64");
  const envelope = {v:1,from:host.id,fromKey:devices[0].e2eKey,ct:blob,nonce:Buffer.alloc(24,1).toString("base64"),keys:{one:blob}};
  em.devices = devices;
  const exchange = (u, packet, sid=u.id)=>service.keyExchange(u,sid,call.id,{envelope:packet});
  await assert.rejects(exchange(guest));
  await assert.rejects(exchange(host,undefined,"other"));
  assert.equal((await exchange(host)).seed,true);
  assert.equal((await exchange(peer)).seed,false);
  await assert.rejects(exchange(peer,{...envelope,from:peer.id,fromKey:devices[1].e2eKey}));
  const mine=await exchange(host,envelope);
  assert.deepEqual(mine.waiting.map(d=>d.id),[peer.id]);
  assert.equal((await exchange(peer)).packet,undefined);
  await assert.rejects(exchange(host,{...envelope,keys:{other:blob}}));
  await exchange(host,{...envelope,keys:{one:blob,two:blob}});
  assert.equal((await exchange(peer)).packet.keys.two,blob);
  parts[1].state = "left";
  await assert.rejects(exchange(peer));
});
