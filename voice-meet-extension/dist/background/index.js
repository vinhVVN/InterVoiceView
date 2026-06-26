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
let chunkCallback = null;
let silenceCallback = null;
chrome.runtime.onMessage.addListener((message) => {
  if (message.type === "OFFSCREEN_CHUNK" && chunkCallback) {
    const binaryString = atob(message.chunkBase64);
    const bytes = new Uint8Array(binaryString.length);
    for (let i = 0; i < binaryString.length; i++) {
      bytes[i] = binaryString.charCodeAt(i);
    }
    chunkCallback(bytes.buffer);
  } else if (message.type === "OFFSCREEN_SILENCE" && silenceCallback) {
    silenceCallback(message.rms);
  }
});
async function startAudioCapture(tabId, onChunk, onSilence) {
  if (activeCaptureHandle) {
    console.warn("[AudioCapture] Already capturing — stopping previous session first.");
    activeCaptureHandle.stop();
  }
  chunkCallback = onChunk;
  if (onSilence) silenceCallback = onSilence;
  const streamId = await new Promise((resolve, reject) => {
    chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }, (id) => {
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else if (!id) reject(new Error("No stream ID returned"));
      else resolve(id);
    });
  });
  const hasOffscreen = await chrome.offscreen.hasDocument();
  if (!hasOffscreen) {
    await chrome.offscreen.createDocument({
      url: "offscreen/index.html",
      reasons: [chrome.offscreen.Reason.USER_MEDIA],
      justification: "Capture tab audio for AI transcriptions"
    });
  }
  const response = await chrome.runtime.sendMessage({
    type: "START_OFFSCREEN_CAPTURE",
    streamId
  });
  if (!(response == null ? void 0 : response.success)) {
    throw new Error((response == null ? void 0 : response.error) || "Failed to start offscreen capture");
  }
  console.log("[AudioCapture] Offscreen capture started successfully.");
  const handle = {
    stop: async () => {
      console.log("[AudioCapture] Stopping offscreen capture...");
      try {
        await chrome.runtime.sendMessage({ type: "STOP_OFFSCREEN_CAPTURE" });
      } catch (err) {
      }
      try {
        await chrome.offscreen.closeDocument();
      } catch (err) {
      }
      chunkCallback = null;
      silenceCallback = null;
      activeCaptureHandle = null;
      console.log("[AudioCapture] Audio capture fully stopped.");
    }
  };
  activeCaptureHandle = handle;
  return handle;
}
function stopAudioCapture() {
  if (activeCaptureHandle) {
    activeCaptureHandle.stop();
  }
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
  function sendFlush() {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "flush_and_process" }));
    } else {
      console.warn("[WsClient] Cannot flush - WebSocket not open.");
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
  return { connect, disconnect, sendAudio, sendFlush, isConnected, reconnect };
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
chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id) return;
  if (currentState === "IDLE" || currentState === "ERROR") {
    console.log("[SW] Extension icon clicked. Starting capture...");
    try {
      await handleStart(tab.id);
    } catch (err) {
      console.error("[SW] Failed to start from icon click:", err);
      transitionTo("ERROR");
    }
  } else if (currentState === "CAPTURING") {
    console.log("[SW] Extension icon clicked. Stopping capture and processing...");
    await handleStop();
  } else {
    console.log("[SW] Extension icon clicked. Closing session...");
    await handleClose();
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
    case "CLOSE_SESSION": {
      await handleClose();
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
  try {
    await chrome.tabs.sendMessage(activeTabId, { type: "SHOW_OVERLAY" });
  } catch (err) {
    console.log("[SW] Injecting content script into active tab...");
    try {
      await chrome.scripting.executeScript({
        target: { tabId: activeTabId },
        files: ["content/loader.js"]
      });
      let success = false;
      for (let i = 0; i < 3; i++) {
        await new Promise((r) => setTimeout(r, 500));
        try {
          await chrome.tabs.sendMessage(activeTabId, { type: "SHOW_OVERLAY" });
          success = true;
          break;
        } catch (e) {
        }
      }
      if (!success) {
        throw new Error("Could not establish connection to the tab.");
      }
    } catch (injectErr) {
      console.error("[SW] Failed to inject content script:", injectErr);
      throw new Error("Cannot inject UI into this tab. Please refresh the page.");
    }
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
    activeTabId,
    // onChunk: called every 250ms with 16kHz mono PCM Float32 data
    (chunk) => {
      if (wsClient == null ? void 0 : wsClient.isConnected()) {
        wsClient.sendAudio(chunk);
      }
    },
    // onSilence: called when Volume Gate drops a silent chunk
    (rms) => {
    }
  );
  chrome.tabs.onUpdated.addListener(handleTabUpdate);
  chrome.tabs.onRemoved.addListener(handleTabRemoved);
  transitionTo("CAPTURING");
  console.log(`[SW] Capture session started. Session: ${sessionId}`);
}
async function handleStop() {
  if (currentState !== "CAPTURING") return;
  console.log("[SW] Stopping audio capture and sending flush command...");
  stopAudioCapture();
  if (wsClient) {
    wsClient.sendFlush();
  }
  transitionTo("PROCESSING");
}
async function handleClose() {
  console.log("[SW] Closing session entirely...");
  stopKeepAlive();
  stopAudioCapture();
  wsClient == null ? void 0 : wsClient.disconnect();
  wsClient = null;
  chrome.tabs.onUpdated.removeListener(handleTabUpdate);
  chrome.tabs.onRemoved.removeListener(handleTabRemoved);
  if (activeTabId) {
    chrome.tabs.sendMessage(activeTabId, { type: "HIDE_OVERLAY" }).catch(() => {
    });
  }
  await chrome.storage.session.remove(STORAGE_KEYS.SESSION);
  activeTabId = null;
  transitionTo("IDLE");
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
