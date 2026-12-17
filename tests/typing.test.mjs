import {test} from "node:test";
import assert from "node:assert/strict";
import {createTypingChannel} from "../mobile/src/shared/typingSender.ts";

for (const kind of ["pm","group"]) {
  test(kind + " resumes recent edits only after authentication and stops on idle", t => {
    t.mock.timers.enable({apis:["Date","setTimeout"]});
    const channel = createTypingChannel();
    const sender = channel.createSender();
    const events = [];
    const socket = {connected:true,emit:(event,data)=>events.push([event,data])};
    const chat = {kind,id:"demo"};
    sender.edit(chat);
    assert.equal(events.length,0);
    channel.connect(socket);
    sender.edit(chat);
    assert.deepEqual(events,[["typing",{...chat,on:true}]]);
    channel.connect(null);
    t.mock.timers.tick(1000);
    channel.connect(socket);
    assert.equal(events.length,2);
    t.mock.timers.tick(4000);
    assert.deepEqual(events[2],["typing",{...chat,on:false}]);
    channel.connect(null);
    sender.edit(chat);
    sender.stop();
    channel.connect(socket);
    assert.equal(events.length,3);
    channel.connect(null);
    sender.edit(chat);
    t.mock.timers.tick(5100);
    channel.connect(socket);
    assert.equal(events.length,3);
  });
}
