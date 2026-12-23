import { classifyIcePairType } from "./utils.js";

export function createWebRtcController({
  state,
  isHostApproved,
  incrementControlRecv,
  injectHostMousePayload,
  injectHostKeyboardPayload,
  getRelay,
  getSessionId,
  log,
  protocol,
}) {
function cleanupWebRtcPeerConnection(caller = "unknown") {
  const prevPcState = state.pc?.connectionState || "none";
  const prevIceState = state.pc?.iceConnectionState || "none";
  const prevCtrlState = state.controlChannel?.readyState || "none";
  const hadPc = !!state.pc || !!state.controlChannel || !!state.dataChannel;

  state.generation += 1;
  state.remoteCandidateQueue = [];
  state.remoteDescriptionSet = false;
  state.selectedPairType = "unknown";
  state.role = null;
  if (state.controlChannel) {
    try { state.controlChannel.close(); } catch (e) {}
    state.controlChannel = null;
  }
  if (state.dataChannel) {
    try { state.dataChannel.close(); } catch (e) {}
    state.dataChannel = null;
  }
  if (state.pc) {
    try { state.pc.close(); } catch (e) {}
    state.pc = null;
  }
  if (hadPc) {
    log(
      "INFO",
      "WebRTC",
      `PeerConnection closed and cleaned up (caller=${caller}, session=${getSessionId() || "none"}, pc=${prevPcState}, ice=${prevIceState}, ctrlDc=${prevCtrlState})`,
      true
    );
  }
}

function setupControlDataChannel(ch, gen, localRole) {
  ch.binaryType = "arraybuffer";
  ch.onopen = () => {
    if (gen !== state.generation) return;
    log("INFO", "WebRTC", `DataChannel OPEN: ${ch.label} (role=${localRole}, ordered=${ch.ordered})`, true);
  };
  ch.onclose = () => {
    if (gen !== state.generation) return;
    if (state.controlChannel === ch) {
      state.controlChannel = null;
    }
    log("INFO", "WebRTC", `DataChannel CLOSED: ${ch.label}`, true);
  };
  ch.onerror = (err) => {
    if (gen !== state.generation) return;
    log("ERROR", "WebRTC", `DataChannel ERROR (${ch.label}): ${err?.message || err}`, true);
  };
  ch.onmessage = async (event) => {
    if (gen !== state.generation) return;
    try {
      let buf = event.data;
      if (buf instanceof Blob) {
        buf = await buf.arrayBuffer();
      } else if (ArrayBuffer.isView(buf)) {
        buf = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      }
      if (!(buf instanceof ArrayBuffer)) return;

      const messages = protocol.decodeMessages(buf);
      for (const msg of messages) {
        if (localRole === "host") {
          if (!isHostApproved()) {
            continue;
          }
          if (msg.type === protocol.MessageType.MouseEvent) {
            incrementControlRecv();
            injectHostMousePayload(msg.payload);
          } else if (msg.type === protocol.MessageType.KeyboardEvent) {
            incrementControlRecv();
            injectHostKeyboardPayload(msg.payload);
          } else if (msg.type === protocol.MessageType.FrameAck) {
            incrementControlRecv();
          }
        } else if (localRole === "controller") {
          if (
            msg.type === protocol.MessageType.FrameAck ||
            msg.type === protocol.MessageType.MouseEvent ||
            msg.type === protocol.MessageType.KeyboardEvent
          ) {
            incrementControlRecv();
          }
        }
      }
    } catch (err) {
      log("WARN", "WebRTC", `gupt-control onmessage decode error: ${err?.message || err}`);
    }
  };
}

async function flushWebRtcCandidateQueue() {
  if (!state.pc || !state.remoteDescriptionSet) return;
  while (state.remoteCandidateQueue.length > 0) {
    const item = state.remoteCandidateQueue.shift();
    try {
      await state.pc.addIceCandidate(item);
      log("INFO", "WebRTC", `Added queued remote ICE candidate (${item.candidate?.slice(0, 60) || ""})`);
    } catch (err) {
      log("WARN", "WebRTC", `Failed to add queued ICE candidate: ${err?.message || err}`);
    }
  }
}

async function initWebRtcPeerConnection(localRole, sessionId, isOfferer) {
  cleanupWebRtcPeerConnection("initWebRtcPeerConnection");
  const gen = state.generation;
  state.role = localRole;
  if (typeof RTCPeerConnection !== "function") {
    log("ERROR", "WebRTC", "RTCPeerConnection is unavailable in this WebView runtime", true);
    return;
  }

  try {
    state.pc = new RTCPeerConnection({
      iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
    });
    log("INFO", "WebRTC", `PeerConnection created (role=${localRole}, session=${sessionId}, offerer=${isOfferer})`, true);
  } catch (err) {
    log("ERROR", "WebRTC", `PeerConnection creation failed: ${err?.message || err}`, true);
    return;
  }

  state.pc.onicegatheringstatechange = () => {
    log("INFO", "WebRTC", `iceGatheringState -> ${state.pc?.iceGatheringState || "closed"}`);
  };

  state.pc.onicecandidate = (event) => {
    if (event.candidate && event.candidate.candidate) {
      log("INFO", "WebRTC", `Local ICE candidate (${localRole}): ${event.candidate.candidate}`);
      if (getRelay()?.readyState === WebSocket.OPEN) {
        getRelay().send(
          protocol.encodeWebRtcCandidate(
            sessionId,
            localRole,
            event.candidate.sdpMid ?? "",
            typeof event.candidate.sdpMLineIndex === "number" ? event.candidate.sdpMLineIndex : 0,
            event.candidate.usernameFragment ?? "",
            event.candidate.candidate
          )
        );
      }
    } else if (!event.candidate) {
      log("INFO", "WebRTC", `Local ICE gathering complete (${localRole})`);
    }
  };

  state.pc.onconnectionstatechange = () => {
    if (gen !== state.generation) return;
    const state = state.pc?.connectionState;
    const lvl = state === "failed" ? "ERROR" : "INFO";
    log(lvl, "WebRTC", `connectionState -> ${state} (session=${sessionId})`, state === "connected" || state === "failed");
    if (state === "failed") {
      cleanupWebRtcPeerConnection("pc-connection-failed");
    }
  };

  state.pc.oniceconnectionstatechange = () => {
    if (gen !== state.generation) return;
    const iceState = state.pc?.iceConnectionState;
    const lvl = iceState === "failed" ? "ERROR" : "INFO";
    log(lvl, "WebRTC", `iceConnectionState -> ${iceState}`, iceState === "connected" || iceState === "failed");
    if (iceState === "connected" || iceState === "completed") {
      try {
        state.pc?.getStats?.().then((stats) => {
          if (gen !== state.generation) return;
          let selectedPairId = null;
          stats.forEach((report) => {
            if (report.type === "transport" && report.selectedCandidatePairId) {
              selectedPairId = report.selectedCandidatePairId;
            }
          });
          let selectedReport = selectedPairId ? stats.get(selectedPairId) : null;
          if (!selectedReport) {
            stats.forEach((report) => {
              if (!selectedReport && report.type === "candidate-pair" && report.nominated && report.state === "succeeded") {
                selectedReport = report;
              }
            });
          }
          if (selectedReport) {
            const local = stats.get(selectedReport.localCandidateId);
            const remote = stats.get(selectedReport.remoteCandidateId);
            const pairType = classifyIcePairType(local?.candidateType, remote?.candidateType);
            state.selectedPairType = pairType;
            log(
              "INFO",
              "WebRTC",
              `Selected ICE pair: type=${pairType} local=${local?.candidateType} remote=${remote?.candidateType} proto=${local?.protocol}`,
              true
            );
          }
        }).catch(() => {});
      } catch (e) {}
    }
  };

  state.pc.ondatachannel = (event) => {
    if (gen !== state.generation) return;
    const ch = event.channel;
    log("INFO", "WebRTC", `Remote DataChannel received: ${ch.label}`, true);
    if (ch.label === "gupt-control") {
      state.controlChannel = ch;
      setupControlDataChannel(ch, gen, localRole);
    } else {
      state.dataChannel = ch;
      state.dataChannel.onopen = () => {
        if (gen !== state.generation) return;
        log("INFO", "WebRTC", `DataChannel OPEN: ${state.dataChannel?.label}`, true);
      };
      state.dataChannel.onclose = () => {
        if (gen !== state.generation) return;
        log("INFO", "WebRTC", `DataChannel CLOSED: ${state.dataChannel?.label}`, true);
      };
      state.dataChannel.onerror = (err) => {
        if (gen !== state.generation) return;
        log("ERROR", "WebRTC", `DataChannel ERROR (${state.dataChannel?.label}): ${err?.message || err}`, true);
      };
    }
  };

  if (isOfferer) {
    try {
      state.dataChannel = state.pc.createDataChannel("gupt-probe");
      log("INFO", "WebRTC", `Created DataChannel: ${state.dataChannel.label}`, true);
      state.dataChannel.onopen = () => {
        if (gen !== state.generation) return;
        log("INFO", "WebRTC", `DataChannel OPEN: ${state.dataChannel?.label}`, true);
      };
      state.dataChannel.onclose = () => {
        if (gen !== state.generation) return;
        log("INFO", "WebRTC", `DataChannel CLOSED: ${state.dataChannel?.label}`, true);
      };
      state.dataChannel.onerror = (err) => {
        if (gen !== state.generation) return;
        log("ERROR", "WebRTC", `DataChannel ERROR (${state.dataChannel?.label}): ${err?.message || err}`, true);
      };

      state.controlChannel = state.pc.createDataChannel("gupt-control", { ordered: true });
      log("INFO", "WebRTC", `Created DataChannel: gupt-control (ordered=${state.controlChannel.ordered})`, true);
      setupControlDataChannel(state.controlChannel, gen, localRole);

      const offer = await state.pc.createOffer();
      await state.pc.setLocalDescription(offer);
      if (getRelay()?.readyState === WebSocket.OPEN) {
        log("INFO", "WebRTC", `Sending SDP Offer (role=${localRole}, len=${offer.sdp.length})`, true);
        getRelay().send(protocol.encodeWebRtcOffer(sessionId, localRole, offer.sdp));
      }
    } catch (err) {
      log("ERROR", "WebRTC", `Offer creation/send failed: ${err?.message || err}`, true);
    }
  } else {
    log("INFO", "WebRTC", `PeerConnection ready as Answerer (role=${localRole}, session=${sessionId})`, true);
  }
}

async function handleWebRtcSignaling(type, payload, localRole, expectedPeerRole, sessionId) {
  if (type === protocol.MessageType.WebRtcOffer || type === protocol.MessageType.WebRtcAnswer) {
    const parsed = protocol.decodeWebRtcSdp(payload);
    if (!parsed || parsed.sessionId !== sessionId || parsed.role !== expectedPeerRole || !parsed.sdp) {
      console.warn("[WebRTC] Rejected invalid/mismatched SDP message");
      return;
    }
    if (type === protocol.MessageType.WebRtcOffer) {
      log("INFO", "WebRTC", `Received SDP Offer (role=${parsed.role}, len=${parsed.sdp.length})`, true);
      if (!state.pc) {
        await initWebRtcPeerConnection(localRole, sessionId, false);
      }
      if (!state.pc || state.remoteDescriptionSet) {
        log("WARN", "WebRTC", "Ignoring duplicate SDP Offer");
        return;
      }
      try {
        await state.pc.setRemoteDescription({ type: "offer", sdp: parsed.sdp });
        state.remoteDescriptionSet = true;
        log("INFO", "WebRTC", "Applied remote SDP Offer", true);
        await flushWebRtcCandidateQueue();
        const answer = await state.pc.createAnswer();
        await state.pc.setLocalDescription(answer);
        if (getRelay()?.readyState === WebSocket.OPEN) {
          log("INFO", "WebRTC", `Sending SDP Answer (role=${localRole}, len=${answer.sdp.length})`, true);
          getRelay().send(protocol.encodeWebRtcAnswer(sessionId, localRole, answer.sdp));
        }
      } catch (err) {
        log("ERROR", "WebRTC", `Offer/Answer processing failed: ${err?.message || err}`, true);
      }
    } else {
      if (!state.pc || state.remoteDescriptionSet) {
        log("WARN", "WebRTC", "Ignoring duplicate/unsolicited SDP Answer");
        return;
      }
      try {
        await state.pc.setRemoteDescription({ type: "answer", sdp: parsed.sdp });
        state.remoteDescriptionSet = true;
        log("INFO", "WebRTC", "Applied remote SDP Answer", true);
        await flushWebRtcCandidateQueue();
      } catch (err) {
        log("ERROR", "WebRTC", `setRemoteDescription(Answer) failed: ${err?.message || err}`, true);
      }
    }
  } else if (type === protocol.MessageType.WebRtcCandidate) {
    const parsed = protocol.decodeWebRtcCandidate(payload);
    if (!parsed || parsed.sessionId !== sessionId || parsed.role !== expectedPeerRole || !parsed.candidate) {
      return;
    }
    const candInit = {
      candidate: parsed.candidate,
      sdpMid: parsed.sdpMid || null,
      sdpMLineIndex: parsed.sdpMLineIndex >= 0 ? parsed.sdpMLineIndex : 0,
    };
    if (!state.pc || !state.remoteDescriptionSet) {
      state.remoteCandidateQueue.push(candInit);
    } else {
      try {
        await state.pc.addIceCandidate(candInit);
        console.log("[WebRTC] Added remote ICE candidate");
      } catch (err) {
        console.warn("[WebRTC] addIceCandidate failed:", err);
      }
    }
  }
}

  return {
    cleanupWebRtcPeerConnection,
    initWebRtcPeerConnection,
    handleWebRtcSignaling,
  };
}
