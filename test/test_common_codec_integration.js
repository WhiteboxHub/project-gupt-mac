import assert from "node:assert/strict";
import fs from "node:fs";
import * as common from "../../project-gupt-common/js/remote-desktop.mjs";
import * as frontend from "../apps/gupt-desktop/src/protocol.js";

assert.equal(frontend.encodeConnectRequest, common.encodeConnectRequest);
assert.equal(frontend.decodeMessages, common.decodeMessages);
assert.equal(frontend.encodeFrameAck, common.encodeFrameAck);
assert.equal(frontend.isV2ServerVersion("1.2.0"), false);
assert.equal(frontend.isV2ServerVersion("1.4.0"), true);

const request = frontend.decodeMessages(frontend.encodeConnectRequest("1234abcd"));
assert.equal(request[0].type, common.MessageType.ConnectRequest);
assert.equal(request[0].payload.byteLength, 96);

const main = fs.readFileSync(new URL("../apps/gupt-desktop/src/main.js", import.meta.url), "utf8");
assert.match(main, /type: "relay_auth"/);
assert.match(main, /relay_auth_ok/);
assert.match(main, /useNativeMacCapture/);
assert.match(main, /check_macos_permissions/);
assert.match(main, /VITE_GUPT_SIGNALING_URL/);
console.log("PASS: Mac client uses Common codec, authenticated relay and Mac host code path");
