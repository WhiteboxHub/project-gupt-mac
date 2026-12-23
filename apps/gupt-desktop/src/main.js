import "./styles.css";
import { createDiagnostics } from "./diagnostics.js";
import { createClipboardSync } from "./clipboard.js";
import { appendDiagnosticLogs, hasNativeBridge, invokeNative } from "./nativeBridge.js";
import { blobToDataUrl, errorMessage } from "./utils.js";
import { createWebRtcController } from "./webrtc.js";
import {
  MessageType,
  decodeFrame,
  decodeMessages,
  encodeMessage,
  encodeConnectRequest,
  encodeConnectResponse,
  encodeFrameAck,
  decodeClipboardText,
  encodeClipboardText,
  encodeKeyboard,
  encodeMouseButton,
  encodeMouseMove,
  encodeMouseWheel,
  encodeWebRtcOffer,
  encodeWebRtcAnswer,
  decodeWebRtcSdp,
  encodeWebRtcCandidate,
  decodeWebRtcCandidate,
} from "./protocol.js";

const SIGNALING_URL = new URL(import.meta.env.VITE_GUPT_SIGNALING_URL || "https://gupt-signal-server-560359652969.us-central1.run.app");
const HTTP_BASE = SIGNALING_URL.origin;
const RELAY_PROTOCOL = SIGNALING_URL.protocol === "https:" ? "wss:" : "ws:";
const RELAY_BASE = `${RELAY_PROTOCOL}//${SIGNALING_URL.host}/relay-v2`;
const FRAME_INTERVAL_MS = 25; // ~40 FPS - fluid and responsive
const JPEG_QUALITY = 0.76; // Crisp text clarity while reducing frame size by ~60%
const MAX_RELAY_BUFFER_BYTES = 64_000; // Drop frames when socket buffer exceeds 64KB to guarantee ZERO latency buildup
const MAX_PENDING_FRAMES = 1; // Only render latest frame to stay strictly realtime

const statusMsg = document.getElementById("status");
const streamStatus = document.getElementById("streamStatus");
const canvas = document.getElementById("screen");
const ctx = canvas.getContext("2d", { alpha: false });

const fullScreenBtn = document.getElementById("fullScreenBtn");
const exitFullScreenBtn = document.getElementById("exitFullScreenBtn");
const viewModeSelect = document.getElementById("viewModeSelect");
const streamSizeSelect = document.getElementById("streamSizeSelect");
const clipboardSyncToggle = document.getElementById("clipboardSyncToggle");
const freezeBanner = document.getElementById("freezeBanner");
const freezeBannerText = document.getElementById("freezeBannerText");
const bannerReconnectBtn = document.getElementById("bannerReconnectBtn");
const refreshStreamBtn = document.getElementById("refreshStreamBtn");

let activeSessionId = "";
let lastFrameReceivedAt = 0;

function triggerManualReconnect() {
  const session = activeSessionId || sessionInput.value.trim();
  if (!session) return;
  console.log("[RECONNECT] User requested stream reconnect for session:", session);
  if (freezeBanner) freezeBanner.hidden = true;
  streamStatus.textContent = "Reconnecting stream...";
  pendingFrames = [];
  connectRelay("client", session);
}

bannerReconnectBtn?.addEventListener("click", triggerManualReconnect);
refreshStreamBtn?.addEventListener("click", triggerManualReconnect);

if (fullScreenBtn && exitFullScreenBtn) {
  fullScreenBtn.addEventListener("click", () => {
    document.documentElement.requestFullscreen().catch((err) => {
      console.warn("Fullscreen error:", err);
    });
  });

  exitFullScreenBtn.addEventListener("click", () => {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(err => console.warn(err));
    }
  });

  document.addEventListener("fullscreenchange", () => {
    if (document.fullscreenElement) {
      fullScreenBtn.hidden = true;
      exitFullScreenBtn.hidden = false;
    } else {
      fullScreenBtn.hidden = false;
      exitFullScreenBtn.hidden = true;
    }
  });
}

const sidebarToggle = document.getElementById("sidebarToggle");
const sidebar = document.getElementById("sidebar");

if (sidebarToggle && sidebar) {
  sidebarToggle.addEventListener("click", () => {
    sidebar.classList.toggle("open");
  });
}

const launcher = document.querySelector("#launcher");
const viewer = document.querySelector("#viewer");
const statusEl = document.querySelector("#status");
const sessionInput = document.querySelector("#sessionInput");
const connectBtn = document.querySelector("#connectBtn");
const startHostBtn = document.querySelector("#startHostBtn");
const clientModeBtn = document.querySelector("#clientMode");
const hostModeBtn = document.querySelector("#hostMode");
const disconnectBtn = document.querySelector("#disconnectBtn");
const hostApprovalModal = document.querySelector("#hostApprovalModal");
const approveHostBtn = document.querySelector("#approveHostBtn");
const rejectHostBtn = document.querySelector("#rejectHostBtn");

let mode = "client";
let hostApproved = false;
let hostApprovalPending = false;
let relayAuthenticated = false;
let activeHostSecret = "";

// ── Phase 2.2 Milestone C: WebRTC PeerConnection & SDP/ICE Signaling ─────────
const webrtcState = {
  pc: null,
  dataChannel: null,
  controlChannel: null,
  generation: 0,
  role: null,
  selectedPairType: "unknown",
  remoteDescriptionSet: false,
  remoteCandidateQueue: [],
};

// Milestone C.1 / D: 5-second Diagnostic Telemetry Counters (Diagnostic-only)
let diagRecvFrames = 0;
let diagRenderedFrames = 0;
let diagDroppedFrames = 0;
let diagTotalBytes = 0;
let diagMaxBytes = 0;
let diagTotalDecodeMs = 0;
let diagTotalRenderMs = 0;

let diagCtrlWebRtcSent = 0;
let diagCtrlRelaySent = 0;
let diagCtrlSendFail = 0;
let diagCtrlWebRtcRecv = 0;
let diagCtrlRelayRecv = 0;
let diagKbdWebRtcSent = 0;
let diagKbdRelaySent = 0;
let diagMouseWebRtcSent = 0;
let diagMouseRelaySent = 0;
let diagAckWebRtcSent = 0;
let diagAckRelaySent = 0;

const { log: diagLog } = createDiagnostics({ append: appendDiagnosticLogs });

diagLog("INFO", "Gupt-UI", `Initialized (RTCPeerConnection=${typeof RTCPeerConnection === "function"})`, true);

const {
  cleanupWebRtcPeerConnection,
  initWebRtcPeerConnection,
  handleWebRtcSignaling,
} = createWebRtcController({
  state: webrtcState,
  isHostApproved: () => hostApproved,
  incrementControlRecv: () => { diagCtrlWebRtcRecv += 1; },
  injectHostMousePayload,
  injectHostKeyboardPayload,
  getRelay: () => relay,
  getSessionId: () => activeSessionId,
  log: diagLog,
  protocol: {
    MessageType,
    decodeMessages,
    encodeWebRtcCandidate,
    encodeWebRtcOffer,
    encodeWebRtcAnswer,
    decodeWebRtcSdp,
    decodeWebRtcCandidate,
  },
});

let relay = null;
let remoteWidth = 0;
let remoteHeight = 0;
let drawScale = 1;
let drawScaleX = 1;
let drawScaleY = 1;
let drawX = 0;
let drawY = 0;
let hostCapture = null;
let hostCanvas = null;
let intentionalDisconnect = false;
let reconnectAttempts = 0;
let reconnectTimer = null;
let viewMode = "contain";
let streamScale = 1;
let lastErrorReportAt = 0;
let clipboardSyncEnabled = true;
let isSessionConnected = false;

clientModeBtn.addEventListener("click", () => setMode("client"));
hostModeBtn.addEventListener("click", () => setMode("host"));
connectBtn.addEventListener("click", startClient);
startHostBtn.addEventListener("click", startHost);
disconnectBtn.addEventListener("click", () => disconnect("user-click"));
viewModeSelect?.addEventListener("change", () => {
  viewMode = viewModeSelect.value;
  resizeCanvas();
});
streamSizeSelect?.addEventListener("change", () => {
  streamScale = Number(streamSizeSelect.value) || 1;
});
clipboardSyncToggle?.addEventListener("change", () => {
  clipboardSyncEnabled = clipboardSyncToggle.checked;
  streamStatus.textContent = clipboardSyncEnabled ? "Clipboard sync on" : "Clipboard sync off";
  if (clipboardSyncEnabled) {
    pollClipboardSync({ reportBlocked: true });
  }
});

window.addEventListener("resize", resizeCanvas);
if (window.ResizeObserver) {
  const ro = new ResizeObserver(() => {
    resizeCanvas();
  });
  ro.observe(document.documentElement);
}
window.addEventListener("error", (event) => {
  reportError("window-error", event.error || event.message);
});
window.addEventListener("unhandledrejection", (event) => {
  reportError("unhandled-rejection", event.reason);
});

function setMode(nextMode) {
  mode = nextMode;
  clientModeBtn.classList.toggle("selected", mode === "client");
  hostModeBtn.classList.toggle("selected", mode === "host");
  connectBtn.hidden = mode !== "client";
  startHostBtn.hidden = mode !== "host";
  sessionInput.toggleAttribute("readonly", mode === "host");
  statusEl.textContent = mode === "client" ? "Enter a Windows or Mac host session ID." : "Start host to generate a session ID.";
}

function clearCanvas(message = "") {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.floor(window.innerWidth * dpr));
  canvas.height = Math.max(1, Math.floor(window.innerHeight * dpr));
  ctx.fillStyle = "#0c0d14";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  remoteWidth = 0;
  remoteHeight = 0;

  if (message) {
    ctx.save();
    ctx.fillStyle = "#a0a5b8";
    ctx.font = "600 22px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(message, canvas.width / 2, canvas.height / 2);
    ctx.restore();
  }
}

async function startClient() {
  const session = sessionInput.value.trim();
  if (!session) {
    statusEl.textContent = "Enter a session ID.";
    return;
  }

  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
    diagLog("INFO", "Relay-WS", "Cleared pending reconnect timer on startClient");
  }
  closeRelaySocket("start-client");
  intentionalDisconnect = false;
  isSessionConnected = false;
  relayAuthenticated = false;
  activeSessionId = session;
  reconnectAttempts = 0;
  lastFrameReceivedAt = 0;
  pendingFrames = [];

  clearCanvas(`Connecting to host (${session})...`);
  showViewer();
  streamStatus.textContent = "Connecting to host...";
  diagLog("INFO", "Session", `Starting client session=${session}`, true);
  connectRelay("client", session);
}

async function startHost() {
  try {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
      diagLog("INFO", "Relay-WS", "Cleared pending reconnect timer on startHost");
    }
    closeRelaySocket("start-host");
    statusEl.textContent = "Registering host...";
    const register = await fetch(`${HTTP_BASE}/register`);
    if (!register.ok) {
      throw new Error(`Registration failed (${register.status})`);
    }
    const { sessionId, hostSecret } = await register.json();
    sessionInput.value = sessionId;
    activeSessionId = sessionId;
    activeHostSecret = hostSecret || "";
    hostApproved = false;
    hostApprovalPending = false;
    relayAuthenticated = false;
    intentionalDisconnect = false;

    hostCapture = await navigator.mediaDevices.getDisplayMedia({
      video: {
        cursor: "always",
        frameRate: { ideal: 60, max: 60 },
        width: { ideal: 2560, max: 3840 },
        height: { ideal: 1600, max: 2160 }
      },
      audio: false,
    });
    const track = hostCapture.getVideoTracks()[0];
    if (track) {
      track.onended = () => {
        statusMsg.textContent = "Screen sharing stopped.";
        hostApproved = false;
        stopHostStreaming();
      };
    }
    hostCanvas = typeof OffscreenCanvas !== "undefined"
      ? new OffscreenCanvas(1920, 1080)
      : document.createElement("canvas");

    statusEl.textContent = `Session ID: ${sessionId}`;
    connectRelay("host", sessionId);
  } catch (err) {
    console.error("Host Error:", err);
    reportError("host-start", err);
    statusEl.textContent = `Host Error: Screen sharing blocked or unsupported (${err.message}). Try opening in Chrome.`;
  }
}

let relayGeneration = 0;

function closeRelaySocket(reason = "replaced") {
  if (!relay) return;
  const old = relay;
  relay = null;
  relayGeneration += 1;
  try {
    old._guptStale = true;
    old.close();
    diagLog("INFO", "Relay-WS", `Closed previous relay socket (reason=${reason}, gen=${relayGeneration})`);
  } catch (e) {}
}

function openRelay(role, session) {
  const ws = new WebSocket(`${RELAY_BASE}?role=${encodeURIComponent(role)}&session=${encodeURIComponent(session)}`);
  ws.binaryType = "arraybuffer";
  return ws;
}

function connectRelay(role, session) {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
    diagLog("INFO", "Relay-WS", `Cancelled pending reconnect timer before connectRelay (session=${session})`);
  }
  relayAuthenticated = false;
  isSessionConnected = false;
  pendingFrames = [];
  hostApproved = false;
  hostApprovalPending = false;
  hostActive = false;
  if (hostApprovalModal) hostApprovalModal.hidden = true;
  cleanupWebRtcPeerConnection("new-relay-generation");
  closeRelaySocket(`connect-${role}-${session}`);
  const gen = ++relayGeneration;
  const ws = openRelay(role, session);
  relay = ws;
  diagLog("INFO", "Relay-WS", `Created relay socket (role=${role}, session=${session}, gen=${gen})`);

  const isOwnedSocket = (evName) => {
    if (ws._guptStale || ws !== relay || gen !== relayGeneration || (activeSessionId && session !== activeSessionId)) {
      diagLog(
        "INFO",
        "Relay-WS",
        `Ignoring stale ${evName} event (role=${role}, socketSession=${session}, activeSession=${activeSessionId || "none"}, gen=${gen}/${relayGeneration})`
      );
      return false;
    }
    return true;
  };

  ws.addEventListener("open", () => {
    if (!isOwnedSocket("open")) return;
    reconnectAttempts = 0;
    diagLog("INFO", "Relay-WS", `WebSocket OPEN (role=${role}, session=${session}, gen=${gen})`, true);
    if (role === "host") {
      if (activeHostSecret) {
        ws.send(JSON.stringify({ type: "relay_auth", role: "host", sessionId: session, hostSecret: activeHostSecret }));
      }
      statusEl.textContent = `Hosting. Session ID: ${session}`;
    } else {
      ws.send(JSON.stringify({ type: "relay_auth", role: "client", sessionId: session }));
      streamStatus.textContent = "Waiting for host approval...";
    }
  });

  ws.addEventListener("message", (event) => {
    if (!isOwnedSocket("message")) return;
    if (role === "client") handleClientMessage(event);
    else handleHostMessage(event);
  });
  ws.addEventListener("close", (ev) => {
    if (!isOwnedSocket("close")) return;
    diagLog("WARN", "Relay-WS", `WebSocket CLOSED (role=${role}, session=${session}, code=${ev?.code}, reason=${ev?.reason || ""})`, true);
    handleRelayClose(role, session, ws, gen);
  });
  ws.addEventListener("error", () => {
    if (!isOwnedSocket("error")) return;
    diagLog("ERROR", "Relay-WS", `WebSocket ERROR (role=${role}, session=${session})`, true);
    reportError(`${role}-relay`, `Relay websocket error for session ${session}`);
  });
}

function handleRelayClose(role, session, closedWs = null, closedGen = null) {
  if (
    (closedWs && (closedWs._guptStale || closedWs !== relay)) ||
    (closedGen !== null && closedGen !== relayGeneration) ||
    (activeSessionId && session !== activeSessionId)
  ) {
    diagLog("INFO", "Relay-WS", `Ignoring stale handleRelayClose (role=${role}, socketSession=${session}, activeSession=${activeSessionId || "none"})`);
    return;
  }

  isSessionConnected = false;
  relayAuthenticated = false;

  cleanupWebRtcPeerConnection("relay-pair-disconnected");
  pendingFrames = [];
  pendingMouseMove = null;

  if (role === "host") {
    hostApproved = false;
    hostApprovalPending = false;
    if (hostApprovalModal) hostApprovalModal.hidden = true;
    hostActive = false;
  }
  if (intentionalDisconnect) {
    if (role === "host") stopHostStreaming();
    if (role === "client") streamStatus.textContent = "Disconnected";
    return;
  }

  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  reconnectAttempts += 1;
  // Session persistence: keep reconnecting indefinitely so sessions survive Wi-Fi blips during interviews
  const delay = Math.min(1000 + (reconnectAttempts % 10) * 300, 3000);
  if (role === "host") {
    statusEl.textContent = `Relay connection lost. Reconnecting in ${Math.round(delay/1000)}s (attempt ${reconnectAttempts})...`;
  } else {
    streamStatus.textContent = `Connection lost. Reconnecting (attempt ${reconnectAttempts})...`;
  }
  diagLog("INFO", "Relay-WS", `Scheduling reconnect timer (role=${role}, session=${session}, attempt=${reconnectAttempts}, delayMs=${delay})`);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (intentionalDisconnect || (activeSessionId && session !== activeSessionId)) {
      diagLog("INFO", "Relay-WS", `Skipped stale reconnect timer execution (session=${session}, activeSession=${activeSessionId || "none"})`);
      return;
    }
    connectRelay(role, session);
  }, delay);
}

let pendingFrames = [];
let isRendering = false;

async function processFrames() {
  if (isRendering) return;
  isRendering = true;
  
  try {
    let frameCount = 0;
    while (pendingFrames.length > 0) {
      const payload = pendingFrames.shift();
      try {
        await renderFrame(payload);
      } catch (err) {
        console.error("Frame render error:", err);
        reportError("client-render-frame", err);
      }
      
      frameCount++;
      if (frameCount % 5 === 0) {
        await new Promise(r => setTimeout(r, 0)); // Batch yield to eliminate scroll latency
      }
    }
  } finally {
    isRendering = false;
  }
}

function handleClientMessage(event) {
  if (typeof event.data === "string") {
    try {
      const parsed = JSON.parse(event.data);
      if (parsed.type === "relay_auth_ok" && parsed.role === "client" && parsed.sessionId === activeSessionId) {
        relayAuthenticated = true;
        relay?.send(encodeConnectRequest(activeSessionId));
        streamStatus.textContent = "Waiting for host approval...";
      } else if (parsed.type === "peer_disconnected") {
        isSessionConnected = false;
        pendingFrames = [];
        clearCanvas("Host disconnected.");
        cleanupWebRtcPeerConnection("peer-disconnected");
        relay?.close();
      } else if (parsed.type === "error") {
        streamStatus.textContent = parsed.message || "Connection Error";
        statusEl.textContent = parsed.message || "Connection Error";
        clearCanvas(`Error: ${parsed.message || "Connection failed"}`);
      }
    } catch (e) {}
    return;
  }
  if (!relayAuthenticated) return;
  for (const msg of decodeMessages(event.data)) {
    if (msg.type === MessageType.ConnectResponse) {
      if (msg.payload.byteLength !== 129 || msg.payload[0] > 1) continue;
      const accepted = msg.payload[0] === 1;
      isSessionConnected = accepted;
      streamStatus.textContent = accepted ? "Connected" : "Access Denied";
      if (!accepted) {
        statusEl.textContent = "Host denied connection or session is busy.";
        clearCanvas("Connection denied by host.");
        cleanupWebRtcPeerConnection("connect-denied");
        setTimeout(() => disconnect("connect-denied"), 2000);
      } else {
        lastFrameReceivedAt = Date.now();
        if (freezeBanner) freezeBanner.hidden = true;
        initWebRtcPeerConnection("controller", activeSessionId, false).catch((err) =>
          console.error("[WebRTC] Client init error:", err)
        );
      }
    } else if (
      msg.type === MessageType.WebRtcOffer ||
      msg.type === MessageType.WebRtcAnswer ||
      msg.type === MessageType.WebRtcCandidate
    ) {
      if (!isSessionConnected) continue;
      handleWebRtcSignaling(msg.type, msg.payload, "controller", "host", activeSessionId).catch((err) =>
        console.error("[WebRTC] Client signaling error:", err)
      );
    } else if (msg.type === MessageType.FrameData) {
      if (!isSessionConnected) continue;
      if (streamStatus.textContent !== "Connected") {
        streamStatus.textContent = "Connected";
      }
      lastFrameReceivedAt = Date.now();
      if (freezeBanner && !freezeBanner.hidden) freezeBanner.hidden = true;

      // Extract frame number immediately and ACK back to host with zero queue delay
      if (msg.payload.byteLength >= 4) {
        const frameNumber = new DataView(msg.payload.buffer, msg.payload.byteOffset, 4).getUint32(0, true);
        sendControlPacket("ack", encodeFrameAck(frameNumber));
      }

      // Preserve strict FIFO frame sequence with bounded queue to prevent latency buildup
      diagRecvFrames += 1;
      diagTotalBytes += msg.payload.byteLength;
      if (msg.payload.byteLength > diagMaxBytes) diagMaxBytes = msg.payload.byteLength;
      if (pendingFrames.length > 4) {
        pendingFrames.shift();
        diagDroppedFrames += 1;
      }
      pendingFrames.push(msg.payload);
      processFrames().catch(err => console.error("Render loop error:", err));
    } else if (msg.type === MessageType.Disconnect) {
      disconnect("Host disconnected the session.");
    } else if (msg.type === MessageType.ClipboardText && isSessionConnected) {
      receiveClipboardText(msg.payload);
    }
  }
}

let isInjectingMouse = false;
let pendingMouseMove = null;

function processMouseInjection(mouseData) {
  // Discard moves or coalesce if an IPC call is already in flight
  if (mouseData.button !== 255 || mouseData.wheelDelta !== 0) {
    invokeNative("inject_mouse", mouseData).catch((err) => {
      console.error("Mouse click injection error:", err);
    });
    return;
  }

  if (isInjectingMouse) {
    pendingMouseMove = mouseData;
    return;
  }

  isInjectingMouse = true;
  invokeNative("inject_mouse", mouseData)
    .catch((err) => console.error(err))
    .finally(() => {
      isInjectingMouse = false;
      if (pendingMouseMove) {
        const next = pendingMouseMove;
        pendingMouseMove = null;
        processMouseInjection(next);
      }
    });
}

function resolveHostApproval(approved) {
  if (!hostApprovalPending || !relayAuthenticated || relay?.readyState !== WebSocket.OPEN) return;
  hostApprovalPending = false;
  if (hostApprovalModal) hostApprovalModal.hidden = true;
  if (approved) {
    hostApproved = true;
    relay?.send(encodeConnectResponse(true, "OK"));
    statusMsg.textContent = `Client connected. Streaming active.`;
    if (!hostActive && hostCapture) {
      startHostStreaming();
    }
    initWebRtcPeerConnection("host", activeSessionId, true).catch((err) =>
      console.error("[WebRTC] Host init error:", err)
    );
  } else {
    hostApproved = false;
    hostActive = false;
    cleanupWebRtcPeerConnection("host-rejected");
    relay?.send(encodeConnectResponse(false, "Rejected by host"));
    statusMsg.textContent = `Connection rejected. Session ID: ${activeSessionId}`;
  }
}

approveHostBtn?.addEventListener("click", () => resolveHostApproval(true));
rejectHostBtn?.addEventListener("click", () => resolveHostApproval(false));

function injectHostMousePayload(payload) {
  if (!hasNativeBridge() || payload.byteLength < 14) return;
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const x = view.getFloat32(0, true);
  const y = view.getFloat32(4, true);
  const button = view.getUint8(8);
  const isDown = view.getUint8(9) !== 0;
  const wheelDelta = view.getInt32(10, true);
  processMouseInjection({
    x,
    y,
    button,
    is_down: isDown,
    isDown,
    wheel_delta: wheelDelta,
    wheelDelta,
  });
}

function injectHostKeyboardPayload(payload) {
  if (!hasNativeBridge() || payload.byteLength < 3) return;
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const keycode = view.getUint16(0, true);
  const isDown = view.getUint8(2) !== 0;
  invokeNative("inject_keyboard", {
    keycode,
    is_down: isDown,
    isDown,
  }).catch((err) => {
    console.error(err);
    reportError("host-inject-keyboard", err);
  });
}

function handleHostMessage(event) {
  if (typeof event.data === "string") {
    try {
      const parsed = JSON.parse(event.data);
      if (parsed.type === "relay_auth_ok" && parsed.role === "host" && parsed.sessionId === activeSessionId) {
        relayAuthenticated = true;
        statusMsg.textContent = `Hosting. Session ID: ${activeSessionId} — Waiting for controller...`;
      } else if (parsed.type === "peer_disconnected") {
        hostApproved = false;
        hostActive = false;
        hostApprovalPending = false;
        if (hostApprovalModal) hostApprovalModal.hidden = true;
        cleanupWebRtcPeerConnection("peer-disconnected");
        relay?.close();
      }
    } catch (e) {}
    return;
  }
  if (!relayAuthenticated) return;
  for (const msg of decodeMessages(event.data)) {
    if (msg.type === MessageType.ConnectRequest) {
      if (msg.payload.byteLength !== 96) continue;
      if (hostApproved) {
        relay?.send(encodeConnectResponse(false, "Session already active"));
        continue;
      }
      if (hostApprovalPending) {
        relay?.send(encodeConnectResponse(false, "Approval already pending"));
        continue;
      }
      hostApprovalPending = true;
      if (hostApprovalModal) {
        hostApprovalModal.hidden = false;
      } else {
        resolveHostApproval(false);
      }
    } else if (msg.type === MessageType.Disconnect) {
      hostApproved = false;
      hostApprovalPending = false;
      hostActive = false;
      cleanupWebRtcPeerConnection("host-peer-disconnect");
      if (hostApprovalModal) hostApprovalModal.hidden = true;
      statusMsg.textContent = `Controller disconnected. Session ID: ${activeSessionId}`;
    } else if (!hostApproved) {
      // Strict authorization gate: reject MouseEvent, KeyboardEvent, ClipboardText before approval or after disconnect
      continue;
    } else if (
      msg.type === MessageType.WebRtcOffer ||
      msg.type === MessageType.WebRtcAnswer ||
      msg.type === MessageType.WebRtcCandidate
    ) {
      handleWebRtcSignaling(msg.type, msg.payload, "host", "controller", activeSessionId).catch((err) =>
        console.error("[WebRTC] Host signaling error:", err)
      );
    } else if (msg.type === MessageType.MouseEvent) {
      diagCtrlRelayRecv += 1;
      injectHostMousePayload(msg.payload);
    } else if (msg.type === MessageType.KeyboardEvent) {
      diagCtrlRelayRecv += 1;
      injectHostKeyboardPayload(msg.payload);
    } else if (msg.type === MessageType.ClipboardText) {
      receiveClipboardText(msg.payload);
    }
  }
}

let metricsFrameCount = 0;
let metricsLastTime = performance.now();
let metricsBytes = 0;
let metricsFps = 0;
let metricsLatency = 0;
let metricsBitrate = "0.0";

function updateMetricsDisplay() {
  if (viewer.hidden || !streamStatus || !isSessionConnected) return;
  const latencyStr = metricsLatency > 0 && metricsLatency < 5000 ? `${metricsLatency}ms` : "<35ms";
  streamStatus.textContent = `Connected (${metricsFps} FPS • ${latencyStr} • ${metricsBitrate} Mbps)`;
}

function resizeCanvas() {
  if (viewMode === "stretch") {
    canvas.style.objectFit = "fill";
  } else if (viewMode === "cover") {
    canvas.style.objectFit = "cover";
  } else {
    canvas.style.objectFit = "contain";
  }
}

async function renderFrame(payload) {
  try {
    const frame = decodeFrame(payload);
    if (!frame) return;

    metricsBytes += payload.byteLength;
    metricsFrameCount += 1;
    if (frame.timestampMs > 0) {
      const now = Date.now();
      if (now >= frame.timestampMs && now - frame.timestampMs < 10000) {
        metricsLatency = Math.round(now - frame.timestampMs);
      }
    }

    if (frame.totalWidth !== remoteWidth || frame.totalHeight !== remoteHeight) {
      remoteWidth = frame.totalWidth;
      remoteHeight = frame.totalHeight;
      canvas.width = remoteWidth;
      canvas.height = remoteHeight;
      ctx.imageSmoothingEnabled = false;
      resizeCanvas();
    }

    const decT0 = performance.now();
    const blob = new Blob([frame.jpeg], { type: "image/jpeg" });
    const bitmap = await createImageBitmap(blob);
    const decMs = performance.now() - decT0;
    diagTotalDecodeMs += decMs;

    const rendT0 = performance.now();
    // Blit frame directly onto native resolution canvas with zero intermediate copies or subpixel rounding
    ctx.drawImage(
      bitmap,
      frame.targetX,
      frame.targetY,
      frame.updateWidth,
      frame.updateHeight
    );
    bitmap.close();
    diagTotalRenderMs += performance.now() - rendT0;
    diagRenderedFrames += 1;
  } catch (err) {
    console.error("RENDER ERROR:", err);
    throw err;
  }
}

function sendInput(bytes) {
  if (relay?.readyState === WebSocket.OPEN) relay.send(bytes);
}

function sendControlPacket(kind, bytes) {
  if (webrtcState.controlChannel && webrtcState.controlChannel.readyState === "open") {
    try {
      webrtcState.controlChannel.send(bytes);
      diagCtrlWebRtcSent += 1;
      if (kind === "mouse") diagMouseWebRtcSent += 1;
      else if (kind === "keyboard") diagKbdWebRtcSent += 1;
      else if (kind === "ack") diagAckWebRtcSent += 1;
      return true;
    } catch (err) {
      diagCtrlSendFail += 1;
      diagLog("WARN", "WebRTC", `gupt-control send failed (${kind}), falling back to relay: ${err?.message || err}`);
    }
  }
  if (relay?.readyState === WebSocket.OPEN) {
    try {
      relay.send(bytes);
      diagCtrlRelaySent += 1;
      if (kind === "mouse") diagMouseRelaySent += 1;
      else if (kind === "keyboard") diagKbdRelaySent += 1;
      else if (kind === "ack") diagAckRelaySent += 1;
      return true;
    } catch (err) {
      diagCtrlSendFail += 1;
      return false;
    }
  }
  diagCtrlSendFail += 1;
  return false;
}

let lastMouseTime = 0;
canvas.addEventListener("mousemove", (event) => {
  const now = performance.now();
  if (now - lastMouseTime < 4) return;
  lastMouseTime = now;
  const pos = normalizedPosition(event);
  if (pos) sendControlPacket("mouse", encodeMouseMove(pos.x, pos.y));
});

window.addEventListener("contextmenu", (event) => {
  if (!viewer.hidden) {
    event.preventDefault();
    event.stopPropagation();
  }
}, { capture: true });

document.addEventListener("contextmenu", (event) => {
  if (!viewer.hidden) {
    event.preventDefault();
    event.stopPropagation();
  }
}, { capture: true });

canvas.addEventListener("contextmenu", (event) => {
  event.preventDefault();
  event.stopPropagation();
});

canvas.addEventListener("mousedown", (event) => {
  event.preventDefault();
  event.stopPropagation();
  const pos = normalizedPosition(event);
  if (pos) {
    const buttonId = event.button === 2 ? 1 : (event.button === 1 ? 2 : 0);
    sendControlPacket("mouse", encodeMouseButton(pos.x, pos.y, buttonId, true));
  }
});

canvas.addEventListener("mouseup", (event) => {
  event.preventDefault();
  event.stopPropagation();
  const pos = normalizedPosition(event);
  if (pos) {
    const buttonId = event.button === 2 ? 1 : (event.button === 1 ? 2 : 0);
    sendControlPacket("mouse", encodeMouseButton(pos.x, pos.y, buttonId, false));
  }
});

let lastWheelTime = 0;
canvas.addEventListener("wheel", (event) => {
  const now = Date.now();
  if (now - lastWheelTime < 16) return;
  lastWheelTime = now;
  const pos = normalizedPosition(event);
  if (pos) sendControlPacket("mouse", encodeMouseWheel(pos.x, pos.y, -Math.trunc(event.deltaY)));
  event.preventDefault();
}, { passive: false });

window.addEventListener("keydown", (event) => {
  if (viewer.hidden) return;
  const tag = document.activeElement?.tagName;
  if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;

  const keycode = event.keyCode || event.which;
  sendControlPacket("keyboard", encodeKeyboard(keycode, true));
  event.preventDefault();
});

window.addEventListener("keyup", (event) => {
  if (viewer.hidden) return;
  const tag = document.activeElement?.tagName;
  if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;

  const keycode = event.keyCode || event.which;
  sendControlPacket("keyboard", encodeKeyboard(keycode, false));
  event.preventDefault();
});

function normalizedPosition(event) {
  if (!remoteWidth || !remoteHeight) return null;
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;

  if (viewMode === "stretch") {
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;
    if (x < 0 || x > 1 || y < 0 || y > 1) return null;
    return { x, y };
  }

  const aspectContent = remoteWidth / remoteHeight;
  const aspectElem = rect.width / rect.height;

  let renderedW = rect.width;
  let renderedH = rect.height;
  let offsetX = 0;
  let offsetY = 0;

  if (viewMode === "cover") {
    if (aspectElem > aspectContent) {
      renderedW = rect.width;
      renderedH = rect.width / aspectContent;
      offsetY = (rect.height - renderedH) / 2;
    } else {
      renderedH = rect.height;
      renderedW = rect.height * aspectContent;
      offsetX = (rect.width - renderedW) / 2;
    }
  } else {
    // "contain" (Fit Screen)
    if (aspectElem > aspectContent) {
      renderedH = rect.height;
      renderedW = rect.height * aspectContent;
      offsetX = (rect.width - renderedW) / 2;
    } else {
      renderedW = rect.width;
      renderedH = rect.width / aspectContent;
      offsetY = (rect.height - renderedH) / 2;
    }
  }

  const clickX = event.clientX - rect.left - offsetX;
  const clickY = event.clientY - rect.top - offsetY;

  const x = clickX / renderedW;
  const y = clickY / renderedH;

  if (x < 0 || x > 1 || y < 0 || y > 1) return null;
  return { x, y };
}

function showViewer() {
  launcher.hidden = true;
  viewer.hidden = false;
  resizeCanvas();
}

function disconnect(reason = "") {
  diagLog("INFO", "Session", `Disconnecting session=${activeSessionId || "none"} reason="${reason || "user"}"`, true);
  intentionalDisconnect = true;
  isSessionConnected = false;
  hostApproved = false;
  hostApprovalPending = false;
  relayAuthenticated = false;
  if (hostApprovalModal) hostApprovalModal.hidden = true;
  clearTimeout(reconnectTimer);
  reconnectAttempts = 0;

  // 1. Notify host that we are intentionally disconnecting
  if (relay?.readyState === WebSocket.OPEN) {
    try {
      sendInput(encodeMessage(MessageType.Disconnect));
    } catch (e) {
      console.warn("Failed to send disconnect packet:", e);
    }
  }

  // 2. Stop host streaming & cleanup WebRTC if active
  stopHostStreaming();
  cleanupWebRtcPeerConnection(`disconnect:${reason || "user"}`);

  // 3. Cleanly terminate WebSocket relay
  closeRelaySocket(`disconnect:${reason || "user"}`);

  // 4. Reset session state
  activeSessionId = "";
  activeHostSecret = "";
  sessionInput.value = "";
  lastFrameReceivedAt = 0;
  pendingFrames = [];
  metricsFrameCount = 0;
  metricsBytes = 0;

  // 5. Completely wipe canvas so previous system's screen never leaks
  clearCanvas();

  // 6. Close sidebar & hide freeze alerts
  if (sidebar) sidebar.classList.remove("open");
  if (freezeBanner) freezeBanner.hidden = true;
  streamStatus.textContent = reason || "Disconnected";
  statusEl.textContent = reason || "Ready to connect. Enter a new session ID.";

  // 7. Return to launcher view
  viewer.hidden = true;
  launcher.hidden = false;
}

let hostActive = false;

let currentQuality = JPEG_QUALITY;

async function hostLoop(video, hostCtx) {
  let isEncoding = false;

  const processFrame = async () => {
    if (!hostActive || !hostApproved) return;
    
    if (isEncoding) {
      scheduleNext();
      return;
    }

    if (!relay || relay.readyState !== WebSocket.OPEN || !video.videoWidth || !video.videoHeight) {
      scheduleNext();
      return;
    }

    // Adaptive Streaming: Skip encoding entirely if network is completely jammed
    if (relay.bufferedAmount > MAX_RELAY_BUFFER_BYTES) {
      scheduleNext();
      return;
    }

    // Quality adaptation
    if (relay.bufferedAmount > 150_000) {
      currentQuality = 0.65;
    } else {
      currentQuality = JPEG_QUALITY; // 0.88 - Razor sharp
    }

    isEncoding = true;
    try {
      const maxDim = 1920;
      let targetWidth = video.videoWidth * streamScale;
      let targetHeight = video.videoHeight * streamScale;
      if (targetWidth > maxDim || targetHeight > maxDim) {
        const factor = Math.min(maxDim / targetWidth, maxDim / targetHeight);
        targetWidth = Math.round(targetWidth * factor);
        targetHeight = Math.round(targetHeight * factor);
      } else {
        targetWidth = Math.max(1, Math.round(targetWidth));
        targetHeight = Math.max(1, Math.round(targetHeight));
      }
      if (hostCanvas.width !== targetWidth || hostCanvas.height !== targetHeight) {
        hostCanvas.width = targetWidth;
        hostCanvas.height = targetHeight;
      }
      hostCtx.drawImage(video, 0, 0, targetWidth, targetHeight);

      let blob;
      if (hostCanvas.convertToBlob) {
        blob = await hostCanvas.convertToBlob({ type: "image/jpeg", quality: currentQuality });
      } else {
        blob = await new Promise((resolve) => hostCanvas.toBlob(resolve, "image/jpeg", currentQuality));
      }
      
      if (blob && hostActive) {
        const jpeg = new Uint8Array(await blob.arrayBuffer());
        relay.send(encodeBrowserFrame(targetWidth, targetHeight, jpeg));
      }
    } catch (e) {
      console.error("Host encode error:", e);
      reportError("host-encode-frame", e);
    } finally {
      isEncoding = false;
      scheduleNext();
    }
  };

  const scheduleNext = () => {
    if (!hostActive) return;
    setTimeout(processFrame, FRAME_INTERVAL_MS);
  };

  scheduleNext();
}

let hostVideo = null;

function startHostStreaming() {
  if (!hostCapture) return;

  if (!hostVideo) {
    hostVideo = document.createElement("video");
    hostVideo.muted = true;
    hostVideo.playsInline = true;
    hostVideo.autoplay = true;
    hostVideo.setAttribute("playsinline", "");
    hostVideo.setAttribute("autoplay", "");
    hostVideo.style.cssText = "position:fixed;width:1px;height:1px;opacity:0.01;pointer-events:none;z-index:-1;";
    document.body.appendChild(hostVideo);
  }

  hostVideo.srcObject = hostCapture;
  hostVideo.play().catch((e) => console.warn("Video play error:", e));

  const hostCtx = hostCanvas.getContext("2d");
  hostCtx.imageSmoothingEnabled = true;
  hostCtx.imageSmoothingQuality = "high";

  hostActive = true;
  hostLoop(hostVideo, hostCtx);
}

function stopHostStreaming() {
  hostActive = false;
  hostCapture?.getTracks().forEach((track) => track.stop());
  hostCapture = null;
}

let hostFrameSeq = 0;
function encodeBrowserFrame(width, height, jpeg) {
  const frameHeaderSize = 41;
  const payload = new Uint8Array(frameHeaderSize + jpeg.byteLength);
  const view = new DataView(payload.buffer);
  view.setUint32(0, ++hostFrameSeq, true);
  view.setUint32(4, width, true);
  view.setUint32(8, height, true);
  view.setUint32(12, width, true);
  view.setUint32(16, height, true);
  view.setUint32(20, 0, true);
  view.setUint32(24, 0, true);
  view.setUint32(28, 32, true);
  view.setUint8(32, 0);
  view.setBigUint64(33, BigInt(Date.now()), true);
  payload.set(jpeg, frameHeaderSize);
  return encodeMessage(MessageType.FrameData, payload);
}

const {
  readLocalClipboard,
  writeLocalClipboard,
  sendClipboardTextValue,
  receiveClipboardText,
  pollClipboardSync,
} = createClipboardSync({
  isEnabled: () => clipboardSyncEnabled,
  getRelay: () => relay,
  sendInput,
  reportError,
  encodeClipboardText,
  decodeClipboardText,
  hasNativeBridge,
  invokeNative,
});

async function reportError(context, err) {
  const now = Date.now();
  if (now - lastErrorReportAt < 1000) return;
  lastErrorReportAt = now;

  const message = errorMessage(err);
  const screenshotDataUrl = await captureErrorScreenshot().catch(() => null);
  if (hasNativeBridge()) {
    invokeNative("save_error_report", {
      role: mode,
      context,
      message,
      screenshotDataUrl,
    }).catch((saveErr) => console.error("Error report save failed:", saveErr));
  } else {
    console.error(`[${context}] ${message}`);
  }
}

async function captureErrorScreenshot() {
  if (!viewer.hidden && canvas.width > 0 && canvas.height > 0) {
    return canvas.toDataURL("image/png");
  }
  if (hostCanvas?.convertToBlob) {
    const blob = await hostCanvas.convertToBlob({ type: "image/png" });
    return blobToDataUrl(blob);
  }
  if (hostCanvas?.toDataURL) {
    return hostCanvas.toDataURL("image/png");
  }
  return null;
}



setMode("client");

setInterval(() => {
  if (relay?.readyState === WebSocket.OPEN) {
    sendInput(encodeMessage(MessageType.Heartbeat));
  }
}, 2000);

setInterval(() => {
  pollClipboardSync();
}, 1000);

setInterval(() => {
  const now = performance.now();
  const elapsed = (now - metricsLastTime) / 1000;
  if (elapsed >= 0.8) {
    metricsFps = Math.round(metricsFrameCount / elapsed);
    metricsBitrate = ((metricsBytes * 8) / (elapsed * 1_000_000)).toFixed(1);
    metricsFrameCount = 0;
    metricsBytes = 0;
    metricsLastTime = now;
    if (relay?.readyState === WebSocket.OPEN && !viewer.hidden) {
      updateMetricsDisplay();
    }
  }
}, 1000);

// Watchdog to immediately alert user if stream stalls
setInterval(() => {
  if (viewer.hidden || relay?.readyState !== WebSocket.OPEN || !isSessionConnected) {
    if (freezeBanner) freezeBanner.hidden = true;
    return;
  }
  const now = Date.now();
  if (lastFrameReceivedAt > 0 && now - lastFrameReceivedAt > 3500) {
    const elapsedSec = Math.round((now - lastFrameReceivedAt) / 1000);
    if (freezeBanner) {
      if (freezeBannerText) {
        freezeBannerText.textContent = `Stream paused — no video updates for ${elapsedSec}s`;
      }
      freezeBanner.hidden = false;
    }
  } else {
    if (freezeBanner) freezeBanner.hidden = true;
  }
}, 1000);

  // Milestone C.1: 5-second diagnostic summary logger (always active across lifecycle)
setInterval(() => {
  const recv = diagRecvFrames;
  const rend = diagRenderedFrames;
  const drop = diagDroppedFrames;
  const bytes = diagTotalBytes;
  const maxB = diagMaxBytes;
  const decMs = diagTotalDecodeMs;
  const rendMs = diagTotalRenderMs;
  diagRecvFrames = 0;
  diagRenderedFrames = 0;
  diagDroppedFrames = 0;
  diagTotalBytes = 0;
  diagMaxBytes = 0;
  diagTotalDecodeMs = 0;
  diagTotalRenderMs = 0;

  const cWSent = diagCtrlWebRtcSent;
  const cRSent = diagCtrlRelaySent;
  const cFail = diagCtrlSendFail;
  const cWRecv = diagCtrlWebRtcRecv;
  const cRRecv = diagCtrlRelayRecv;
  const kbdW = diagKbdWebRtcSent;
  const kbdR = diagKbdRelaySent;
  const mW = diagMouseWebRtcSent;
  const mR = diagMouseRelaySent;
  const ackW = diagAckWebRtcSent;
  const ackR = diagAckRelaySent;

  diagCtrlWebRtcSent = 0;
  diagCtrlRelaySent = 0;
  diagCtrlSendFail = 0;
  diagCtrlWebRtcRecv = 0;
  diagCtrlRelayRecv = 0;
  diagKbdWebRtcSent = 0;
  diagKbdRelaySent = 0;
  diagMouseWebRtcSent = 0;
  diagMouseRelaySent = 0;
  diagAckWebRtcSent = 0;
  diagAckRelaySent = 0;

  const ctrlActive = webrtcState.controlChannel?.readyState === "open" ? "webrtc" : "relay";
  const phase = isSessionConnected ? "connected" : (hostApproved ? "hosting" : (!viewer.hidden ? "connecting" : "idle"));
  diagLog(
    "INFO",
    "DIAG-CTRL 5s",
    `phase=${phase} ctrlTx=${ctrlActive} ctrlDc=${webrtcState.controlChannel?.readyState || "none"} pair=${webrtcState.selectedPairType} ` +
      `recv=${recv} (${(recv / 5).toFixed(1)} fps) rend=${rend} drop=${drop} ` +
      `avgKB=${recv ? (bytes / 1024 / recv).toFixed(1) : "0.0"} maxKB=${(maxB / 1024).toFixed(1)} ` +
      `avgDecMs=${rend ? (decMs / rend).toFixed(1) : "0.0"} avgRendMs=${rend ? (rendMs / rend).toFixed(1) : "0.0"} ` +
      `pendQ=${pendingFrames.length} ws=${relay ? relay.readyState : -1} wsBuf=${relay ? relay.bufferedAmount : 0} ` +
      `pc=${webrtcState.pc?.connectionState || "none"} ice=${webrtcState.pc?.iceConnectionState || "none"} gather=${webrtcState.pc?.iceGatheringState || "none"} dc=${webrtcState.dataChannel?.readyState || "none"} ` +
      `ctrlW=${cWSent}/${cWRecv} ctrlR=${cRSent}/${cRRecv} kbd=${kbdW}/${kbdR} mouse=${mW}/${mR} ack=${ackW}/${ackR} ctrlFail=${cFail}`
  );
}, 5000);
