const __vite_import_meta_env__ = {};
const WS_BASE_URL = typeof import.meta !== "undefined" && (__vite_import_meta_env__ == null ? void 0 : __vite_import_meta_env__.VITE_WS_URL) || "ws://localhost:8000";
const WS_SESSION_ENDPOINT = (sessionId) => `${WS_BASE_URL}/ws/session/${sessionId}`;
const KEEP_ALIVE_ALARM_NAME = "voicemeet-keepalive";
const KEEP_ALIVE_INTERVAL_SECONDS = 20;
const WS_RECONNECT = {
  MAX_ATTEMPTS: 5,
  INITIAL_DELAY_MS: 1e3,
  MAX_DELAY_MS: 16e3,
  BACKOFF_MULTIPLIER: 2
};
const STORAGE_KEYS = {
  SESSION: "voicemeet_session"
};
function startKeepAlive() {
  chrome.alarms.create(KEEP_ALIVE_ALARM_NAME, {
    // `delayInMinutes`: time until first fire. We want it fast.
    // Minimum is 0 (fire immediately after creation) but Chrome
    // enforces a minimum of 1 minute for PERIODIC alarms.
    // For the initial delay, 0 works fine.
    delayInMinutes: 0,
    // `periodInMinutes`: fires repeatedly every N minutes.
    // We convert our seconds constant to minutes.
    // Chrome's minimum is 0.016667 minutes (= 1 second).
    periodInMinutes: KEEP_ALIVE_INTERVAL_SECONDS / 60
  });
  console.log(
    `[KeepAlive] Alarm "${KEEP_ALIVE_ALARM_NAME}" set — fires every ${KEEP_ALIVE_INTERVAL_SECONDS}s to prevent SW sleep.`
  );
}
function stopKeepAlive() {
  chrome.alarms.clear(KEEP_ALIVE_ALARM_NAME, (wasCleared) => {
    if (wasCleared) {
      console.log(`[KeepAlive] Alarm "${KEEP_ALIVE_ALARM_NAME}" cleared.`);
    }
  });
}
let activeCaptureHandle = null;
async function startAudioCapture(onChunk, onSilence) {
  if (activeCaptureHandle) {
    console.warn("[AudioCapture] Already capturing — stopping previous session first.");
    activeCaptureHandle.stop();
    activeCaptureHandle = null;
  }
  const stream = await captureCurrentTab();
  const audioContext = new AudioContext();
  console.log(`[AudioCapture] AudioContext sample rate: ${audioContext.sampleRate}Hz`);
  const workletUrl = chrome.runtime.getURL("worklet/audioProcessor.worklet.js");
  try {
    await audioContext.audioWorklet.addModule(workletUrl);
  } catch (err) {
    stream.getTracks().forEach((t) => t.stop());
    await audioContext.close();
    throw new Error(`[AudioCapture] Failed to load AudioWorklet: ${err}`);
  }
  const sourceNode = audioContext.createMediaStreamSource(stream);
  const workletNode = new AudioWorkletNode(
    audioContext,
    "voice-meet-audio-processor",
    {
      // Number of input channels we'll process.
      // tabCapture gives stereo (2ch), the worklet downmixes to mono.
      numberOfInputs: 1,
      numberOfOutputs: 0,
      // no audio output needed
      channelCount: 2,
      // request stereo input
      channelCountMode: "explicit",
      channelInterpretation: "speakers"
    }
  );
  workletNode.port.onmessage = (event) => {
    const { type, buffer, rms } = event.data;
    if (type === "audioChunk" && buffer) {
      onChunk(buffer);
    }
  };
  workletNode.port.onmessageerror = (event) => {
    console.error("[AudioCapture] WorkletNode message error:", event);
  };
  sourceNode.connect(workletNode);
  const audioTrack = stream.getAudioTracks()[0];
  audioTrack.addEventListener("ended", () => {
    console.warn("[AudioCapture] Audio track ended unexpectedly — cleaning up.");
    handle.stop();
  });
  const handle = {
    stream,
    stop: () => {
      console.log("[AudioCapture] Stopping audio capture...");
      try {
        sourceNode.disconnect();
      } catch (_) {
      }
      try {
        workletNode.port.close();
      } catch (_) {
      }
      try {
        workletNode.disconnect();
      } catch (_) {
      }
      stream.getTracks().forEach((track) => {
        track.stop();
        console.log(`[AudioCapture] Stopped track: ${track.kind} (${track.label})`);
      });
      audioContext.close().catch(
        (err) => console.warn("[AudioCapture] Error closing AudioContext:", err)
      );
      activeCaptureHandle = null;
      console.log("[AudioCapture] Audio capture fully stopped.");
    }
  };
  activeCaptureHandle = handle;
  console.log("[AudioCapture] Audio capture started successfully.");
  return handle;
}
function stopAudioCapture() {
  if (activeCaptureHandle) {
    activeCaptureHandle.stop();
    activeCaptureHandle = null;
  }
}
function captureCurrentTab() {
  return new Promise((resolve, reject) => {
    chrome.tabCapture.capture(
      {
        audio: true,
        video: false
        // audioConstraints: Advanced constraints we could set here:
        // echoCancellation, noiseSuppression — but for tab capture
        // (not microphone), these don't apply and are ignored.
      },
      (stream) => {
        if (chrome.runtime.lastError) {
          reject(
            new Error(
              `[AudioCapture] tabCapture.capture failed: ${chrome.runtime.lastError.message}`
            )
          );
          return;
        }
        if (!stream) {
          reject(
            new Error(
              "[AudioCapture] tabCapture returned null stream. Ensure the tab has active audio and the user has granted permission."
            )
          );
          return;
        }
        const audioTracks = stream.getAudioTracks();
        if (audioTracks.length === 0) {
          reject(new Error("[AudioCapture] MediaStream has no audio tracks."));
          return;
        }
        console.log(
          `[AudioCapture] Tab captured. Audio tracks: ${audioTracks.length}`,
          audioTracks.map((t) => ({ label: t.label, state: t.readyState }))
        );
        resolve(stream);
      }
    );
  });
}
function createWsClient(sessionId, callbacks) {
  const wsUrl = WS_SESSION_ENDPOINT(sessionId);
  let ws = null;
  let reconnectAttempts = 0;
  let reconnectTimer = null;
  let isIntentionalDisconnect = false;
  const MAX_QUEUE_SIZE = 20;
  const audioQueue = [];
  async function connect() {
    return new Promise((resolve, reject) => {
      console.log(`[WsClient] Connecting to: ${wsUrl}`);
      ws = new WebSocket(wsUrl);
      ws.binaryType = "arraybuffer";
      ws.onopen = () => {
        console.log("[WsClient] Connected.");
        reconnectAttempts = 0;
        flushAudioQueue();
        resolve();
      };
      ws.onmessage = (event) => {
        handleInboundMessage(event);
      };
      ws.onerror = (event) => {
        console.error("[WsClient] WebSocket error:", event);
      };
      ws.onclose = (event) => {
        console.warn(
          `[WsClient] Connection closed. Code: ${event.code}, Reason: ${event.reason || "none"}, Clean: ${event.wasClean}`
        );
        if (isIntentionalDisconnect) {
          console.log("[WsClient] Intentional disconnect — not reconnecting.");
          return;
        }
        if (reconnectAttempts === 0 && !event.wasClean) {
          reject(new Error(`WebSocket closed before connecting: ${event.reason}`));
          return;
        }
        callbacks.onDisconnect();
        scheduleReconnect();
      };
    });
  }
  function disconnect() {
    isIntentionalDisconnect = true;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.close(1e3, "User stopped session");
    }
    ws = null;
    audioQueue.length = 0;
    console.log("[WsClient] Disconnected intentionally.");
  }
  function sendAudio(chunk) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(chunk);
    } else {
      if (audioQueue.length >= MAX_QUEUE_SIZE) {
        audioQueue.shift();
        console.warn("[WsClient] Audio queue full — dropped oldest chunk.");
      }
      audioQueue.push(chunk);
    }
  }
  function isConnected() {
    return ws !== null && ws.readyState === WebSocket.OPEN;
  }
  async function reconnect() {
    if (isConnected()) return;
    await attemptReconnect();
  }
  function scheduleReconnect() {
    if (reconnectAttempts >= WS_RECONNECT.MAX_ATTEMPTS) {
      console.error("[WsClient] Max reconnect attempts reached.");
      callbacks.onMaxRetriesExceeded();
      return;
    }
    const baseDelay = Math.min(
      WS_RECONNECT.INITIAL_DELAY_MS * Math.pow(WS_RECONNECT.BACKOFF_MULTIPLIER, reconnectAttempts),
      WS_RECONNECT.MAX_DELAY_MS
    );
    const jitter = baseDelay * 0.1 * (Math.random() * 2 - 1);
    const delay = Math.round(baseDelay + jitter);
    reconnectAttempts++;
    console.log(
      `[WsClient] Reconnect attempt ${reconnectAttempts}/${WS_RECONNECT.MAX_ATTEMPTS} in ${delay}ms...`
    );
    reconnectTimer = setTimeout(attemptReconnect, delay);
  }
  async function attemptReconnect() {
    try {
      isIntentionalDisconnect = false;
      await connect();
      callbacks.onReconnect();
      console.log("[WsClient] Reconnected successfully.");
    } catch (err) {
      console.error("[WsClient] Reconnect attempt failed:", err);
      scheduleReconnect();
    }
  }
  function flushAudioQueue() {
    if (audioQueue.length === 0) return;
    console.log(`[WsClient] Flushing ${audioQueue.length} queued audio chunks...`);
    while (audioQueue.length > 0) {
      const chunk = audioQueue.shift();
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(chunk);
      }
    }
  }
  function handleInboundMessage(event) {
    if (typeof event.data !== "string") {
      console.warn("[WsClient] Unexpected binary message from server — ignoring.");
      return;
    }
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      console.error("[WsClient] Failed to parse inbound message:", event.data);
      return;
    }
    switch (message.type) {
      case "transcript":
        if (message.data) callbacks.onTranscript(message.data);
        break;
      case "token":
        if (message.data) callbacks.onToken(message.data);
        break;
      case "done":
        callbacks.onDone();
        break;
      case "error":
        callbacks.onError(message.error ?? "Unknown server error");
        break;
      case "ack":
        console.log("[WsClient] Server ACK received:", message);
        break;
      default:
        console.warn("[WsClient] Unknown message type:", message.type);
    }
  }
  return { connect, disconnect, sendAudio, isConnected, reconnect };
}
let currentState = "IDLE";
let wsClient = null;
let activeTabId = null;
chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== KEEP_ALIVE_ALARM_NAME) return;
  console.log(`[SW] Keep-alive heartbeat — state: ${currentState}`);
  if (currentState === "CAPTURING" && wsClient && !wsClient.isConnected()) {
    console.warn("[SW] WebSocket found disconnected on heartbeat — reconnecting...");
    await wsClient.reconnect();
  }
});
chrome.runtime.onMessage.addListener(
  (message, sender, sendResponse) => {
    console.log(`[SW] Received message: ${message.type}`, message);
    handleMessage(message, sender, sendResponse);
    return true;
  }
);
async function handleMessage(message, sender, sendResponse) {
  switch (message.type) {
    case "START_CAPTURE": {
      if (currentState !== "IDLE" && currentState !== "ERROR") {
        console.warn(`[SW] START_CAPTURE ignored — current state: ${currentState}`);
        sendResponse({ success: false, reason: `Already in state: ${currentState}` });
        return;
      }
      try {
        await handleStart(message.tabId);
        sendResponse({ success: true, sessionId: generateSessionId() });
      } catch (err) {
        const errorMsg = err instanceof Error ? err.message : String(err);
        console.error("[SW] START_CAPTURE failed:", errorMsg);
        transitionTo("ERROR");
        sendResponse({ success: false, reason: errorMsg });
      }
      break;
    }
    case "STOP_CAPTURE": {
      await handleStop();
      sendResponse({ success: true });
      break;
    }
    case "PING": {
      sendResponse({
        alive: true,
        state: currentState,
        tabId: activeTabId
      });
      break;
    }
    default:
      console.warn(`[SW] Unknown message type: ${message.type}`);
  }
}
async function handleStart(tabId) {
  transitionTo("INITIALIZING");
  startKeepAlive();
  if (tabId) {
    activeTabId = tabId;
  } else {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!(tab == null ? void 0 : tab.id)) throw new Error("Could not determine active tab ID.");
    activeTabId = tab.id;
  }
  const sessionId = generateSessionId();
  const sessionInfo = {
    sessionId,
    tabId: activeTabId,
    startedAt: Date.now(),
    state: "INITIALIZING"
  };
  await chrome.storage.session.set({ [STORAGE_KEYS.SESSION]: sessionInfo });
  wsClient = createWsClient(sessionId, {
    onToken: (token) => {
      broadcastToContentScript({
        type: "LLM_TOKEN",
        payload: { text: token }
      });
    },
    onTranscript: (text) => {
      broadcastToContentScript({
        type: "TRANSCRIPT_CHUNK",
        payload: { text }
      });
    },
    onDone: () => {
      broadcastToContentScript({ type: "LLM_DONE", payload: {} });
    },
    onError: (error) => {
      console.error("[SW] WebSocket error from backend:", error);
      broadcastToContentScript({
        type: "ERROR",
        payload: { error }
      });
    },
    onDisconnect: () => {
      if (currentState === "CAPTURING") {
        transitionTo("RECONNECTING");
      }
    },
    onReconnect: () => {
      if (currentState === "RECONNECTING") {
        transitionTo("CAPTURING");
      }
    },
    onMaxRetriesExceeded: () => {
      transitionTo("ERROR");
      stopKeepAlive();
      broadcastToContentScript({
        type: "ERROR",
        payload: { error: "Connection lost. Please restart the session." }
      });
    }
  });
  await wsClient.connect();
  await startAudioCapture(
    // onChunk: called every 250ms with 16kHz mono PCM Float32 data
    (chunk) => {
      if (wsClient == null ? void 0 : wsClient.isConnected()) {
        wsClient.sendAudio(chunk);
      }
    }
  );
  chrome.tabs.onUpdated.addListener(handleTabUpdate);
  chrome.tabs.onRemoved.addListener(handleTabRemoved);
  transitionTo("CAPTURING");
  console.log(`[SW] Capture session started. Session: ${sessionId}`);
}
async function handleStop() {
  console.log("[SW] Stopping capture session...");
  stopKeepAlive();
  stopAudioCapture();
  wsClient == null ? void 0 : wsClient.disconnect();
  wsClient = null;
  chrome.tabs.onUpdated.removeListener(handleTabUpdate);
  chrome.tabs.onRemoved.removeListener(handleTabRemoved);
  await chrome.storage.session.remove(STORAGE_KEYS.SESSION);
  activeTabId = null;
  transitionTo("IDLE");
  console.log("[SW] Capture session fully stopped.");
}
function handleTabUpdate(tabId, changeInfo) {
  if (tabId !== activeTabId) return;
  if (changeInfo.status === "loading" && changeInfo.url) {
    console.warn(`[SW] Active tab navigated to: ${changeInfo.url}`);
    broadcastToContentScript({
      type: "ERROR",
      payload: { error: "Tab navigated. Audio capture lost. Please restart." }
    });
    handleStop();
  }
}
function handleTabRemoved(tabId) {
  if (tabId !== activeTabId) return;
  console.warn("[SW] Active tab was closed.");
  handleStop();
}
function transitionTo(newState) {
  const prevState = currentState;
  currentState = newState;
  console.log(`[SW] State: ${prevState} → ${newState}`);
  broadcastToContentScript({
    type: "STATE_CHANGED",
    payload: { state: newState }
  });
  updateBadge(newState);
}
function updateBadge(state) {
  const badgeMap = {
    IDLE: { text: "", color: "#6B7280" },
    INITIALIZING: { text: "...", color: "#F59E0B" },
    CAPTURING: { text: "ON", color: "#10B981" },
    PROCESSING: { text: "AI", color: "#6366F1" },
    RECONNECTING: { text: "↻", color: "#F59E0B" },
    ERROR: { text: "ERR", color: "#EF4444" }
  };
  const badge = badgeMap[state] ?? { text: "", color: "#6B7280" };
  chrome.action.setBadgeText({ text: badge.text });
  chrome.action.setBadgeBackgroundColor({ color: badge.color });
}
function broadcastToContentScript(message) {
  if (!activeTabId) return;
  chrome.tabs.sendMessage(activeTabId, message).catch((err) => {
    var _a;
    if (!((_a = err.message) == null ? void 0 : _a.includes("No tab with id"))) {
      console.warn("[SW] Could not send to content script:", err.message);
    }
  });
}
function generateSessionId() {
  return `vm_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}
async function recoverStateOnStartup() {
  const stored = await chrome.storage.session.get(STORAGE_KEYS.SESSION);
  const session = stored[STORAGE_KEYS.SESSION];
  if (session && session.state === "CAPTURING") {
    console.warn(
      "[SW] Detected orphaned session from previous SW instance. Cleaning up and resetting to IDLE.",
      session
    );
    await chrome.storage.session.remove(STORAGE_KEYS.SESSION);
    transitionTo("IDLE");
    if (session.tabId) {
      chrome.tabs.sendMessage(session.tabId, {
        type: "ERROR",
        payload: {
          error: "Session interrupted (browser restarted). Please click Start again."
        }
      }).catch(() => {
      });
    }
  }
}
recoverStateOnStartup();
console.log("[SW] Voice Meet AI Service Worker initialized.");
//# sourceMappingURL=index.js.map
