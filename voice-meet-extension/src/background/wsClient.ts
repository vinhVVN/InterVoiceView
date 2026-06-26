// ============================================================
// background/wsClient.ts — WebSocket Client with Auto-Reconnect
//
// Manages the bidirectional WebSocket connection between the
// Service Worker and the FastAPI backend.
//
// Features:
//   - Binary audio frame sending (ArrayBuffer, zero-copy)
//   - Exponential backoff reconnection
//   - Audio chunk queuing during reconnect
//   - Inbound message parsing (transcript, LLM tokens, errors)
// ============================================================

import { WS_RECONNECT, WS_SESSION_ENDPOINT } from '../shared/constants';
import type { WsInboundMessage } from '../shared/types';

// ── Callbacks interface ────────────────────────────────────────

export interface WsClientCallbacks {
  onToken: (token: string) => void;
  onTranscript: (text: string) => void;
  onDone: () => void;
  onError: (error: string) => void;
  onDisconnect: () => void;
  onReconnect: () => void;
  onMaxRetriesExceeded: () => void;
}

// ── WsClient interface ─────────────────────────────────────────

export interface WsClient {
  connect: () => Promise<void>;
  disconnect: () => void;
  sendAudio: (chunk: ArrayBuffer) => void;
  sendFlush: () => void;
  isConnected: () => boolean;
  reconnect: () => Promise<void>;
}

// ── Factory function ───────────────────────────────────────────

/**
 * Creates a managed WebSocket client for a given session.
 *
 * @param sessionId  Unique session identifier (used in WS URL path)
 * @param callbacks  Event handlers for inbound messages and state changes
 */
export function createWsClient(
  sessionId: string,
  callbacks: WsClientCallbacks
): WsClient {
  const wsUrl = WS_SESSION_ENDPOINT(sessionId);

  let ws: WebSocket | null = null;
  let reconnectAttempts = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let isIntentionalDisconnect = false;

  /**
   * Audio chunk queue — chunks that arrive while the WebSocket is
   * reconnecting are buffered here and flushed on reconnection.
   *
   * Max queue: 20 chunks × 16KB = 320KB — enough for ~5 seconds of audio.
   * Older chunks are dropped if the queue overflows.
   */
  const MAX_QUEUE_SIZE = 20;
  const audioQueue: ArrayBuffer[] = [];

  // ── connect ──────────────────────────────────────────────────

  async function connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      console.log(`[WsClient] Connecting to: ${wsUrl}`);

      ws = new WebSocket(wsUrl);
      ws.binaryType = 'arraybuffer'; // Receive binary frames as ArrayBuffer

      ws.onopen = () => {
        console.log('[WsClient] Connected.');
        reconnectAttempts = 0; // Reset backoff counter on success

        // Flush any queued audio chunks
        flushAudioQueue();

        resolve();
      };

      ws.onmessage = (event: MessageEvent) => {
        handleInboundMessage(event);
      };

      ws.onerror = (event) => {
        console.error('[WsClient] WebSocket error:', event);
        // onerror is always followed by onclose, so we handle
        // the actual reconnect logic in onclose.
      };

      ws.onclose = (event) => {
        console.warn(
          `[WsClient] Connection closed. Code: ${event.code}, ` +
          `Reason: ${event.reason || 'none'}, ` +
          `Clean: ${event.wasClean}`
        );

        if (isIntentionalDisconnect) {
          console.log('[WsClient] Intentional disconnect — not reconnecting.');
          return;
        }

        // Reject the connect() promise if we never successfully connected
        if (reconnectAttempts === 0 && !event.wasClean) {
          reject(new Error(`WebSocket closed before connecting: ${event.reason}`));
          return;
        }

        callbacks.onDisconnect();
        scheduleReconnect();
      };
    });
  }

  // ── disconnect ────────────────────────────────────────────────

  function disconnect(): void {
    isIntentionalDisconnect = true;

    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }

    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.close(1000, 'User stopped session');
    }

    ws = null;
    audioQueue.length = 0;
    console.log('[WsClient] Disconnected intentionally.');
  }

  // ── sendAudio ─────────────────────────────────────────────────

  /**
   * Sends a raw PCM audio chunk as a binary WebSocket frame.
   *
   * If the connection is open, sends immediately.
   * If reconnecting, queues the chunk (up to MAX_QUEUE_SIZE).
   *
   * The ArrayBuffer is sent directly — no JSON wrapper, no base64.
   * The backend identifies binary frames as audio data.
   */
  function sendAudio(chunk: ArrayBuffer): void {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(chunk);
    } else {
      // Queue for later delivery
      if (audioQueue.length >= MAX_QUEUE_SIZE) {
        // Drop oldest chunk to make room (ring buffer behavior)
        audioQueue.shift();
        console.warn('[WsClient] Audio queue full — dropped oldest chunk.');
      }
      audioQueue.push(chunk);
    }
  }

  // ── sendFlush ─────────────────────────────────────────────────

  function sendFlush(): void {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'flush_and_process' }));
    } else {
      console.warn('[WsClient] Cannot flush - WebSocket not open.');
    }
  }

  // ── isConnected ───────────────────────────────────────────────

  function isConnected(): boolean {
    return ws !== null && ws.readyState === WebSocket.OPEN;
  }

  // ── reconnect (public) ────────────────────────────────────────

  async function reconnect(): Promise<void> {
    if (isConnected()) return; // Already connected, nothing to do
    await attemptReconnect();
  }

  // ── Private helpers ───────────────────────────────────────────

  function scheduleReconnect(): void {
    if (reconnectAttempts >= WS_RECONNECT.MAX_ATTEMPTS) {
      console.error('[WsClient] Max reconnect attempts reached.');
      callbacks.onMaxRetriesExceeded();
      return;
    }

    // Exponential backoff with jitter:
    // Delay = min(INITIAL × 2^attempts, MAX) + random jitter (±10%)
    const baseDelay = Math.min(
      WS_RECONNECT.INITIAL_DELAY_MS * Math.pow(WS_RECONNECT.BACKOFF_MULTIPLIER, reconnectAttempts),
      WS_RECONNECT.MAX_DELAY_MS
    );
    const jitter = baseDelay * 0.1 * (Math.random() * 2 - 1); // ±10%
    const delay = Math.round(baseDelay + jitter);

    reconnectAttempts++;
    console.log(
      `[WsClient] Reconnect attempt ${reconnectAttempts}/${WS_RECONNECT.MAX_ATTEMPTS} ` +
      `in ${delay}ms...`
    );

    reconnectTimer = setTimeout(attemptReconnect, delay);
  }

  async function attemptReconnect(): Promise<void> {
    try {
      isIntentionalDisconnect = false;
      await connect();
      callbacks.onReconnect();
      console.log('[WsClient] Reconnected successfully.');
    } catch (err) {
      console.error('[WsClient] Reconnect attempt failed:', err);
      scheduleReconnect(); // Schedule another attempt
    }
  }

  /** Sends all queued audio chunks after a successful reconnect */
  function flushAudioQueue(): void {
    if (audioQueue.length === 0) return;

    console.log(`[WsClient] Flushing ${audioQueue.length} queued audio chunks...`);
    while (audioQueue.length > 0) {
      const chunk = audioQueue.shift()!;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(chunk);
      }
    }
  }

  /** Parses and routes inbound JSON messages from the backend */
  function handleInboundMessage(event: MessageEvent): void {
    // We only send binary to server; server only sends text (JSON) to us
    if (typeof event.data !== 'string') {
      console.warn('[WsClient] Unexpected binary message from server — ignoring.');
      return;
    }

    let message: WsInboundMessage;
    try {
      message = JSON.parse(event.data) as WsInboundMessage;
    } catch {
      console.error('[WsClient] Failed to parse inbound message:', event.data);
      return;
    }

    switch (message.type) {
      case 'transcript':
        if (message.data) callbacks.onTranscript(message.data);
        break;

      case 'token':
        // Each token is one word/subword from the streaming LLM response
        if (message.data) callbacks.onToken(message.data);
        break;

      case 'done':
        // LLM has finished generating for this utterance
        callbacks.onDone();
        break;

      case 'error':
        callbacks.onError(message.error ?? 'Unknown server error');
        break;

      case 'ack':
        // Server acknowledged our connection — no action needed
        console.log('[WsClient] Server ACK received:', message);
        break;

      default:
        console.warn('[WsClient] Unknown message type:', message.type);
    }
  }

  // ── Return the public interface ────────────────────────────────
  return { connect, disconnect, sendAudio, sendFlush, isConnected, reconnect };
}
