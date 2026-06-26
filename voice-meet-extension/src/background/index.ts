// ============================================================
// background/index.ts — Service Worker Entry Point
//
// This is the brain of the extension. As a Manifest V3 Service
// Worker, it:
//
//   1. Listens for messages from the Popup UI (START / STOP)
//   2. Manages the keep-alive alarm (prevents SW sleep)
//   3. Orchestrates audio capture via audioCapture.ts
//   4. Connects to the backend via WebSocket (wsClient.ts)
//   5. Broadcasts AI responses to the Content Script overlay
//   6. Maintains a simple state machine for robustness
//
// CRITICAL MV3 NOTES:
//   - Service Workers have NO access to the DOM
//   - `window`, `document`, `localStorage` are UNAVAILABLE here
//   - Use chrome.storage.session / chrome.storage.local instead
//   - AudioContext IS available in Service Workers (as of Chrome 109+)
//     but requires the offscreen document workaround on Chrome <109.
//     We target Chrome 120+ for this project.
// ============================================================

import { startKeepAlive, stopKeepAlive } from './keepAlive';
import { startAudioCapture, stopAudioCapture, AudioCaptureHandle } from './audioCapture';
import { createWsClient, WsClient } from './wsClient';
import {
  KEEP_ALIVE_ALARM_NAME,
  STORAGE_KEYS,
} from '../shared/constants';
import type {
  ExtensionState,
  PopupToBackgroundMessage,
  BackgroundToContentMessage,
  SessionInfo,
} from '../shared/types';

// ── Module-level state ────────────────────────────────────────
// These variables persist for the lifetime of the Service Worker
// instance. If Chrome terminates and restarts the SW, they reset
// to their initial values — which is why we also persist critical
// state to chrome.storage.session.

let currentState: ExtensionState = 'IDLE';
let captureHandle: AudioCaptureHandle | null = null;
let wsClient: WsClient | null = null;
let activeTabId: number | null = null;

// ── 1. chrome.alarms listener ─────────────────────────────────
//
// This listener fires every 20 seconds from our keep-alive alarm.
// Its mere existence wakes the Service Worker if it went idle.
// We also use it to check the WebSocket connection health.

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== KEEP_ALIVE_ALARM_NAME) return;

  // The SW is now awake. Log heartbeat for debugging.
  console.log(`[SW] Keep-alive heartbeat — state: ${currentState}`);

  // If we're supposed to be capturing but the WS is disconnected,
  // attempt reconnect (wsClient handles backoff internally).
  if (currentState === 'CAPTURING' && wsClient && !wsClient.isConnected()) {
    console.warn('[SW] WebSocket found disconnected on heartbeat — reconnecting...');
    await wsClient.reconnect();
  }
});

// ── 2. chrome.action.onClicked listener ───────────────────────
//
// Because we removed the popup, clicking the extension icon triggers this.
// We use this to toggle the capture session on the current active tab.

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id) return;
  
  if (currentState === 'IDLE' || currentState === 'ERROR') {
    console.log('[SW] Extension icon clicked. Starting capture...');
    try {
      await handleStart(tab.id);
    } catch (err) {
      console.error('[SW] Failed to start from icon click:', err);
      transitionTo('ERROR');
    }
  } else if (currentState === 'CAPTURING') {
    console.log('[SW] Extension icon clicked. Stopping capture and processing...');
    await handleStop();
  } else {
    // If processing or reconnecting, clicking again closes it fully
    console.log('[SW] Extension icon clicked. Closing session...');
    await handleClose();
  }
});

// ── 3. chrome.runtime.onMessage listener ──────────────────────
//
// Handles messages from:
//   - Content script (PING for health check, STOP from control bar)

chrome.runtime.onMessage.addListener(
  (
    message: PopupToBackgroundMessage,
    sender,
    sendResponse
  ) => {
    console.log(`[SW] Received message: ${message.type}`, message);

    // Must return true if we want to use sendResponse asynchronously
    // (i.e., after an await). Chrome closes the message channel
    // synchronously if we don't return true immediately.
    handleMessage(message, sender, sendResponse);
    return true;
  }
);

/**
 * Async handler for incoming runtime messages.
 * Separated from the listener to allow async/await usage.
 */
async function handleMessage(
  message: PopupToBackgroundMessage,
  sender: chrome.runtime.MessageSender,
  sendResponse: (response?: unknown) => void
): Promise<void> {
  switch (message.type) {

    // ── START_CAPTURE ──────────────────────────────────────────
    case 'START_CAPTURE': {
      if (currentState !== 'IDLE' && currentState !== 'ERROR') {
        console.warn(`[SW] START_CAPTURE ignored — current state: ${currentState}`);
        sendResponse({ success: false, reason: `Already in state: ${currentState}` });
        return;
      }

      try {
        await handleStart(message.tabId);
        sendResponse({ success: true, sessionId: generateSessionId() });
      } catch (err) {
        const errorMsg = err instanceof Error ? err.message : String(err);
        console.error('[SW] START_CAPTURE failed:', errorMsg);
        transitionTo('ERROR');
        sendResponse({ success: false, reason: errorMsg });
      }
      break;
    }

    // ── STOP_CAPTURE ───────────────────────────────────────────
    case 'STOP_CAPTURE': {
      await handleStop();
      sendResponse({ success: true });
      break;
    }

    // ── CLOSE_SESSION ──────────────────────────────────────────
    case 'CLOSE_SESSION': {
      await handleClose();
      sendResponse({ success: true });
      break;
    }

    // ── PING ────────────────────────────────────────────────────
    case 'PING': {
      // Content script uses this to check if SW is alive and get current state
      sendResponse({
        alive: true,
        state: currentState,
        tabId: activeTabId,
      });
      break;
    }

    default:
      console.warn(`[SW] Unknown message type: ${(message as any).type}`);
  }
}

// ── 4. Start capture session ───────────────────────────────────

/**
 * Orchestrates the full startup sequence:
 *   IDLE → INITIALIZING → CAPTURING
 *
 * 1. Start keep-alive alarm to prevent SW sleep
 * 2. Capture tab audio via chrome.tabCapture
 * 3. Connect WebSocket to backend
 * 4. Wire audio chunks to WS sender
 */
async function handleStart(tabId?: number): Promise<void> {
  transitionTo('INITIALIZING');

  // ── 3a. Start keep-alive FIRST ────────────────────────────────
  // Start the alarm before any async operations. If tabCapture takes
  // time and the SW goes idle, the alarm will wake it back up.
  startKeepAlive();

  // ── 3b. Get active tab ID ─────────────────────────────────────
  if (tabId) {
    activeTabId = tabId;
  } else {
    // Fallback: query the active tab in the current window
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error('Could not determine active tab ID.');
    activeTabId = tab.id;
  }

  // ── 3c. Ensure Content Script is injected & show overlay ──────
  try {
    await chrome.tabs.sendMessage(activeTabId, { type: 'SHOW_OVERLAY' } as BackgroundToContentMessage);
  } catch (err) {
    console.log('[SW] Injecting content script into active tab...');
    try {
      await chrome.scripting.executeScript({
        target: { tabId: activeTabId },
        files: ['content/loader.js']
      });
      // Retry sending message up to 3 times to allow for dynamic import delay
      let success = false;
      for (let i = 0; i < 3; i++) {
        await new Promise(r => setTimeout(r, 500));
        try {
          await chrome.tabs.sendMessage(activeTabId, { type: 'SHOW_OVERLAY' } as BackgroundToContentMessage);
          success = true;
          break;
        } catch (e) { /* ignore and retry */ }
      }
      if (!success) {
        throw new Error("Could not establish connection to the tab.");
      }
    } catch (injectErr) {
      console.error('[SW] Failed to inject content script:', injectErr);
      throw new Error("Cannot inject UI into this tab. Please refresh the page.");
    }
  }

  // ── 3d. Generate session ID ────────────────────────────────────
  const sessionId = generateSessionId();

  // Persist session info so we can restore state if SW restarts
  const sessionInfo: SessionInfo = {
    sessionId,
    tabId: activeTabId,
    startedAt: Date.now(),
    state: 'INITIALIZING',
  };
  await chrome.storage.session.set({ [STORAGE_KEYS.SESSION]: sessionInfo });

  // ── 3d. Connect WebSocket ──────────────────────────────────────
  wsClient = createWsClient(sessionId, {
    onToken: (token: string) => {
      // Stream each LLM token to the content script overlay
      broadcastToContentScript({
        type: 'LLM_TOKEN',
        payload: { text: token },
      });
    },
    onTranscript: (text: string) => {
      // Show the STT transcript in the overlay
      broadcastToContentScript({
        type: 'TRANSCRIPT_CHUNK',
        payload: { text },
      });
    },
    onDone: () => {
      broadcastToContentScript({ type: 'LLM_DONE', payload: {} });
    },
    onError: (error: string) => {
      console.error('[SW] WebSocket error from backend:', error);
      broadcastToContentScript({
        type: 'ERROR',
        payload: { error },
      });
    },
    onDisconnect: () => {
      if (currentState === 'CAPTURING') {
        transitionTo('RECONNECTING');
      }
    },
    onReconnect: () => {
      if (currentState === 'RECONNECTING') {
        transitionTo('CAPTURING');
      }
    },
    onMaxRetriesExceeded: () => {
      transitionTo('ERROR');
      stopKeepAlive();
      broadcastToContentScript({
        type: 'ERROR',
        payload: { error: 'Connection lost. Please restart the session.' },
      });
    },
  });

  await wsClient.connect();

  // ── 3e. Start audio capture ────────────────────────────────────
  captureHandle = await startAudioCapture(
    activeTabId,
    // onChunk: called every 250ms with 16kHz mono PCM Float32 data
    (chunk: ArrayBuffer) => {
      if (wsClient?.isConnected()) {
        wsClient.sendAudio(chunk);
      }
      // If WS is reconnecting, chunks are queued inside wsClient
    },
    // onSilence: called when Volume Gate drops a silent chunk
    (rms: number) => {
      // Optionally forward silence signal to backend for VAD state sync
      // wsClient?.sendSilence(rms); // implement if needed
    }
  );

  // ── 3f. Watch for tab navigation / closure ─────────────────────
  // If the user navigates away from Meet/Zoom, the audio track ends.
  // We listen for tab updates to show a warning in the overlay.
  chrome.tabs.onUpdated.addListener(handleTabUpdate);
  chrome.tabs.onRemoved.addListener(handleTabRemoved);

  transitionTo('CAPTURING');
  console.log(`[SW] Capture session started. Session: ${sessionId}`);
}

// ── 4. Stop capture and Process ────────────────────────────────
// Changes CAPTURING -> PROCESSING
async function handleStop(): Promise<void> {
  if (currentState !== 'CAPTURING') return;
  console.log('[SW] Stopping audio capture and sending flush command...');

  // Stop capturing from mic
  stopAudioCapture();
  captureHandle = null;

  // Send flush to backend
  if (wsClient) {
    wsClient.sendFlush();
  }

  transitionTo('PROCESSING');
}

// ── 5. Close Session ───────────────────────────────────────────
// Fully cleans up and HIDES overlay

async function handleClose(): Promise<void> {
  console.log('[SW] Closing session entirely...');

  stopKeepAlive();
  stopAudioCapture();
  captureHandle = null;

  wsClient?.disconnect();
  wsClient = null;

  chrome.tabs.onUpdated.removeListener(handleTabUpdate);
  chrome.tabs.onRemoved.removeListener(handleTabRemoved);

  if (activeTabId) {
    chrome.tabs.sendMessage(activeTabId, { type: 'HIDE_OVERLAY' } as BackgroundToContentMessage).catch(() => {});
  }

  await chrome.storage.session.remove(STORAGE_KEYS.SESSION);
  activeTabId = null;

  transitionTo('IDLE');
}

// ── 5. Tab event handlers ──────────────────────────────────────

function handleTabUpdate(
  tabId: number,
  changeInfo: chrome.tabs.TabChangeInfo
): void {
  if (tabId !== activeTabId) return;

  // If the tab navigates to a new URL, the audio capture is lost
  if (changeInfo.status === 'loading' && changeInfo.url) {
    console.warn(`[SW] Active tab navigated to: ${changeInfo.url}`);
    broadcastToContentScript({
      type: 'ERROR',
      payload: { error: 'Tab navigated. Audio capture lost. Please restart.' },
    });
    handleStop();
  }
}

function handleTabRemoved(tabId: number): void {
  if (tabId !== activeTabId) return;

  console.warn('[SW] Active tab was closed.');
  handleStop();
}

// ── 6. State machine ───────────────────────────────────────────

/**
 * Transitions to a new state and notifies all content scripts
 * so the overlay UI can update its visual state indicator.
 */
function transitionTo(newState: ExtensionState): void {
  const prevState = currentState;
  currentState = newState;

  console.log(`[SW] State: ${prevState} → ${newState}`);

  broadcastToContentScript({
    type: 'STATE_CHANGED',
    payload: { state: newState },
  });

  // Update badge icon to give visual feedback in Chrome toolbar
  updateBadge(newState);
}

function updateBadge(state: ExtensionState): void {
  const badgeMap: Partial<Record<ExtensionState, { text: string; color: string }>> = {
    IDLE:          { text: '',    color: '#6B7280' },
    INITIALIZING:  { text: '...',  color: '#F59E0B' },
    CAPTURING:     { text: 'ON',   color: '#10B981' },
    PROCESSING:    { text: 'AI',   color: '#6366F1' },
    RECONNECTING:  { text: '↻',    color: '#F59E0B' },
    ERROR:         { text: 'ERR',  color: '#EF4444' },
  };

  const badge = badgeMap[state] ?? { text: '', color: '#6B7280' };
  chrome.action.setBadgeText({ text: badge.text });
  chrome.action.setBadgeBackgroundColor({ color: badge.color });
}

// ── 7. Helpers ─────────────────────────────────────────────────

/**
 * Sends a message to ALL content scripts currently injected in
 * matching tabs (Meet, Zoom, Teams). The overlay UI listens for
 * these messages to update its display.
 *
 * We query all matching tabs instead of sending to a specific tabId
 * in case the user has the extension open across multiple tabs.
 */
function broadcastToContentScript(message: BackgroundToContentMessage): void {
  if (!activeTabId) return;

  chrome.tabs.sendMessage(activeTabId, message).catch((err) => {
    // This is expected if the content script hasn't loaded yet
    // or the tab has been closed. Not a critical error.
    if (!err.message?.includes('No tab with id')) {
      console.warn('[SW] Could not send to content script:', err.message);
    }
  });
}

/** Generates a unique session ID for WebSocket routing */
function generateSessionId(): string {
  return `vm_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

// ── 8. Startup recovery ────────────────────────────────────────
//
// When Chrome restarts the Service Worker (e.g., after being killed),
// we check if there was an active session and restore state.
// This prevents the UI from getting stuck in a broken state.

async function recoverStateOnStartup(): Promise<void> {
  const stored = await chrome.storage.session.get(STORAGE_KEYS.SESSION);
  const session = stored[STORAGE_KEYS.SESSION] as SessionInfo | undefined;

  if (session && session.state === 'CAPTURING') {
    console.warn(
      '[SW] Detected orphaned session from previous SW instance. ' +
      'Cleaning up and resetting to IDLE.',
      session
    );
    // The previous SW died mid-session. We can't recover the
    // audio stream (it's gone), so reset cleanly and notify user.
    await chrome.storage.session.remove(STORAGE_KEYS.SESSION);
    transitionTo('IDLE');

    // Try to notify the content script if it's still open
    if (session.tabId) {
      chrome.tabs.sendMessage(session.tabId, {
        type: 'ERROR',
        payload: {
          error: 'Session interrupted (browser restarted). Please click Start again.',
        },
      } as BackgroundToContentMessage).catch(() => {});
    }
  }
}

// Run recovery check when the SW initializes
recoverStateOnStartup();

console.log('[SW] Voice Meet AI Service Worker initialized.');
