import assert from "node:assert/strict";

import { createDiagnostics } from "../apps/gupt-desktop/src/diagnostics.js";
import { createClipboardSync } from "../apps/gupt-desktop/src/clipboard.js";
import { createWebRtcController } from "../apps/gupt-desktop/src/webrtc.js";
import { classifyIcePairType, errorMessage } from "../apps/gupt-desktop/src/utils.js";
import { hasNativeBridge, invokeNative } from "../apps/gupt-desktop/src/nativeBridge.js";

async function testDiagnosticsFlushAndBoundedQueue() {
  const batches = [];
  const output = [];
  const diagnostics = createDiagnostics({
    append: async (entries) => batches.push(entries),
    maxBuffer: 2,
    consoleRef: { log: (line) => output.push(line), warn: () => {}, error: () => {} },
  });
  diagnostics.log("INFO", "test", "first");
  diagnostics.log("WARN", "test", "second");
  diagnostics.log("INFO", "test", "third", true);
  await Promise.resolve();
  assert.equal(batches.length, 1);
  assert.equal(batches[0].length, 2);
  assert.match(batches[0][0], /second/);
  assert.match(batches[0][1], /third/);
  assert.equal(output.length, 2); // INFO entries use console.log; WARN uses console.warn.
}

async function testClipboardSyncDeduplicatesAndUsesBrowserFallback() {
  let clipboard = "";
  const sent = [];
  const errors = [];
  globalThis.WebSocket = { OPEN: 1 };
  const sync = createClipboardSync({
    isEnabled: () => true,
    getRelay: () => ({ readyState: 1 }),
    sendInput: (value) => sent.push(value),
    reportError: (...args) => errors.push(args),
    encodeClipboardText: (value) => ({ encoded: value }),
    decodeClipboardText: (value) => ({ text: value }),
    hasNativeBridge: () => false,
    invokeNative: async () => { throw new Error("must not call native bridge"); },
    navigatorRef: {
      clipboard: {
        readText: async () => clipboard,
        writeText: async (value) => { clipboard = value; },
      },
    },
    consoleRef: { log: () => {}, warn: () => {} },
  });

  clipboard = "local value";
  await sync.pollClipboardSync();
  assert.deepEqual(sent, [{ encoded: "local value" }]);

  await sync.receiveClipboardText("remote value");
  assert.equal(clipboard, "remote value");

  await sync.receiveClipboardText("remote value");
  assert.equal(errors.length, 0);
  assert.deepEqual(sent, [{ encoded: "local value" }]);
}

async function testWebRtcCleanupResetsInjectedState() {
  const state = {
    pc: { connectionState: "connected", iceConnectionState: "connected", close() {} },
    dataChannel: { readyState: "open", close() {} },
    controlChannel: { readyState: "open", close() {} },
    generation: 4,
    role: "host",
    selectedPairType: "host-to-host",
    remoteDescriptionSet: true,
    remoteCandidateQueue: [{ candidate: "candidate" }],
  };
  const logs = [];
  const controller = createWebRtcController({
    state,
    isHostApproved: () => true,
    incrementControlRecv: () => {},
    injectHostMousePayload: () => {},
    injectHostKeyboardPayload: () => {},
    getRelay: () => null,
    getSessionId: () => "test-session",
    log: (...args) => logs.push(args),
    protocol: { MessageType: {}, decodeMessages: () => [] },
  });

  controller.cleanupWebRtcPeerConnection("unit-test");
  assert.equal(state.pc, null);
  assert.equal(state.dataChannel, null);
  assert.equal(state.controlChannel, null);
  assert.equal(state.generation, 5);
  assert.equal(state.role, null);
  assert.equal(state.remoteDescriptionSet, false);
  assert.deepEqual(state.remoteCandidateQueue, []);
  assert.equal(logs.length, 1);
}

async function testUtilityContracts() {
  assert.equal(classifyIcePairType("host", "relay"), "TURN-relayed(host->relay)");
  assert.match(errorMessage(new Error("broken")), /Error: broken/);
  assert.equal(errorMessage("plain error"), "plain error");
}

async function testNativeBridgeIsOptionalOutsideTauri() {
  const previous = globalThis.window;
  try {
    globalThis.window = {};
    assert.equal(hasNativeBridge(), false);
    await assert.rejects(() => invokeNative("missing"), /Native desktop bridge is unavailable/);
    globalThis.window = { __TAURI__: { core: { invoke: async (command, payload) => ({ command, payload }) } } };
    assert.equal(hasNativeBridge(), true);
    assert.deepEqual(await invokeNative("ping", { ok: true }), { command: "ping", payload: { ok: true } });
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
}

await testDiagnosticsFlushAndBoundedQueue();
await testClipboardSyncDeduplicatesAndUsesBrowserFallback();
await testWebRtcCleanupResetsInjectedState();
await testUtilityContracts();
await testNativeBridgeIsOptionalOutsideTauri();
console.log("PASS: Mac app diagnostics, clipboard, WebRTC controller, utilities and native bridge modules");
