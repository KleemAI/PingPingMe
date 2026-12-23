// Run after compiling the backend. No accounts or database writes needed.
const test = require("node:test");
const assert = require("node:assert/strict");
const { RealtimeGateway } = require("../dist/realtime/realtime.gateway");

test("order views can only silence other sockets of the same signed-in user", () => {
  const gateway = new RealtimeGateway();
  const sent = [];
  const socket = {
    data: {},
    to: room => ({ emit: (name, id) => sent.push([room, name, id]) }),
  };
  const id = "po_abcdef123456";
  gateway.orderViewed(socket, id);
  socket.data.user = { id: "seller" };
  gateway.orderViewed(socket, { id, userId: "someone-else" });
  gateway.orderViewed(socket, "invalid");
  gateway.orderViewed(socket, id);
  assert.deepEqual(sent, [["user:seller", "p2p_order_viewed", id]]);
});
