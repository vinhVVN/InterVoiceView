// ============================================================
// shared/types.ts — Shared type definitions for the extension
// Used by: background, content script, popup
// ============================================================

/** All possible states of the extension's audio capture lifecycle */
export type ExtensionState =
  | 'IDLE'
  | 'INITIALIZING'
  | 'CAPTURING'
  | 'PROCESSING'
  | 'RECONNECTING'
  | 'ERROR';

/** Message types exchanged via chrome.runtime.sendMessage */
export type MessageType =
  | 'START_CAPTURE'
  | 'STOP_CAPTURE'
  | 'STATE_CHANGED'
  | 'TRANSCRIPT_CHUNK'
  | 'LLM_TOKEN'
  | 'LLM_DONE'
  | 'ERROR'
  | 'PING'
  | 'START_OFFSCREEN_CAPTURE'
  | 'STOP_OFFSCREEN_CAPTURE'
  | 'SHOW_OVERLAY'
  | 'HIDE_OVERLAY'
  | 'CLOSE_SESSION';

/** A message from Popup → Service Worker */
export interface PopupToBackgroundMessage {
  type: Extract<MessageType, 'START_CAPTURE' | 'STOP_CAPTURE' | 'PING' | 'OFFSCREEN_CHUNK' | 'OFFSCREEN_SILENCE' | 'CLOSE_SESSION'>;
  tabId?: number;
  streamId?: string;
  chunkBase64?: string;
  rms?: number;
}

/** A message from Service Worker → Content Script */
export interface BackgroundToContentMessage {
  type: Extract<MessageType, 'STATE_CHANGED' | 'TRANSCRIPT_CHUNK' | 'LLM_TOKEN' | 'LLM_DONE' | 'ERROR' | 'SHOW_OVERLAY' | 'HIDE_OVERLAY'>;
  payload?: {
    state?: ExtensionState;
    text?: string;           // transcript or LLM token
    error?: string;
    sessionId?: string;
  };
}

/** WebSocket messages sent FROM the backend TO the extension */
export interface WsInboundMessage {
  type: 'transcript' | 'token' | 'done' | 'error' | 'ack';
  data?: string;
  sessionId?: string;
  error?: string;
}

/** Audio configuration used by the AudioWorklet */
export interface AudioConfig {
  inputSampleRate: number;   // typically 48000 (browser default)
  outputSampleRate: number;  // target 16000 (Whisper optimal)
  chunkDurationMs: number;   // ms per chunk sent over WebSocket (250ms)
  rmsThreshold: number;      // Volume Gate: drop chunks below this RMS level
}

/** Current session info stored in chrome.storage.session */
export interface SessionInfo {
  sessionId: string;
  tabId: number;
  startedAt: number; // Date.now()
  state: ExtensionState;
}
