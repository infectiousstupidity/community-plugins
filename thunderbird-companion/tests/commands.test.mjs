import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const script = readFileSync(new URL("../companion/background.js", import.meta.url), "utf8");
const trash = {
  op: "trash", id: 22, expiresAt: 16000,
  accountId: "A", folderPath: "/Inbox", headerMessageId: "H",
};

function mailbox(ackProtocol = 2) {
  const moves = [];
  const timers = [];
  const listener = { addListener() {} };
  let port;
  let now = 1000;
  const messenger = {
    runtime: {
      getManifest: () => ({ version: "0.2.1" }),
      connectNative() {
        port = {
          onMessage: { addListener(fn) { port.receive = fn; } },
          onDisconnect: { addListener(fn) { port.peerDisconnect = fn; } },
          disconnect() { this.closed = true; },
          sent: [],
          postMessage(message) { this.sent.push(message); },
        };
        return port;
      },
    },
    accounts: { list: () => [], onCreated: listener, onUpdated: listener, onDeleted: listener },
    folders: {
      query: () => [{ id: "bin", accountId: "A", path: "/Trash", specialUse: ["trash"] }],
      getFolderCapabilities: () => ({ canDeleteMessages: true }),
    },
    messages: {
      onNewMailReceived: listener, onMoved: listener, onUpdated: listener, onDeleted: listener,
      query: () => ({ messages: [] }),
      get: () => ({ headerMessageId: "H", folder: { accountId: "A", path: "/Inbox", id: "in" } }),
      move: (ids, destination) => moves.push([ids[0], destination]),
    },
  };
  const context = vm.createContext({
    messenger, setInterval() {}, clearTimeout() {}, Date: { now: () => now },
    setTimeout: (fn, ms) => timers.push({ fn, ms }),
  });
  vm.runInContext(script, context);
  function handshake(protocol = 2) {
    assert.equal(port.sent[0].bridgeProtocol, 2);
    port.receive({ type: "hello_ack", bridgeProtocol: protocol });
  }
  handshake(ackProtocol);
  return {
    messenger, moves, timers, handshake,
    port: () => port,
    submit(...commands) {
      port.receive({ type: "commands", commands });
      return vm.runInContext("commandChain", context);
    },
    reconnect() {
      port.peerDisconnect();
      context.connectNative();
      handshake();
      return port.sent;
    },
    expire() { now = 16001; },
  };
}

test("disconnect drops waiting Trash and results from the previous port", async () => {
  const box = mailbox();
  let finish;
  box.messenger.messages.archive = () => new Promise(resolve => { finish = resolve; });
  const pending = box.submit({ op: "archive", id: 1, expiresAt: 16000 }, trash);
  await Promise.resolve();
  const sent = box.reconnect();
  finish();
  await pending;
  assert.deepEqual(box.moves, []);
  assert.equal(sent.length, 1);
  await box.submit(trash);
  assert.deepEqual(box.moves, [[22, "bin"]]);
});

test("mismatched hello_ack disconnects locally and retries to protocol 2", async () => {
  const box = mailbox(1);
  const stale = box.port();
  assert.equal(stale.closed, true);
  const retry = box.timers.find(timer => timer.ms === 5000);
  assert.ok(retry, "local disconnect must schedule a retry");
  retry.fn();
  assert.notEqual(box.port(), stale);
  box.handshake(2);
  await box.submit(trash);
  assert.deepEqual(box.moves, [[22, "bin"]]);
});

for (const event of ["expire", "reconnect"]) {
  test(event + " during folder lookup prevents the move", async () => {
    const box = mailbox();
    box.messenger.folders.getFolderCapabilities = () => {
      box[event]();
      return { canDeleteMessages: true };
    };
    await box.submit(trash);
    assert.deepEqual(box.moves, []);
  });
}

test("expired and missing deadlines never reach the mail API", async () => {
  const box = mailbox();
  let calls = 0;
  box.messenger.messages.archive = () => calls++;
  box.expire();
  await box.submit({ op: "archive", id: 1 }, { op: "archive", id: 2, expiresAt: 16000 });
  assert.equal(calls, 0);
});

test("mark all read stops between batches when the deadline passes", async () => {
  const box = mailbox();
  const messages = Array.from({ length: 26 }, (_, id) => ({ id }));
  box.messenger.messages.query = () => ({ messages });
  let updated = 0;
  box.messenger.messages.update = () => {
    updated++;
    if (updated === 25) box.expire();
  };
  await box.submit({ op: "mark_all_read", expiresAt: 16000 });
  assert.equal(updated, 25);
});
