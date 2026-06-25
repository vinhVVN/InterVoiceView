// ============================================================
// shared/constants.ts — Project-wide constants
// ============================================================

/** WebSocket server URL — override via .env in Vite build */
export const WS_BASE_URL =
  (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_WS_URL) ||
  'ws://localhost:8000';

export const WS_SESSION_ENDPOINT = (sessionId: string) =>
  `${WS_BASE_URL}/ws/session/${sessionId}`;

// ── Audio Pipeline ────────────────────────────────────────────
export const AUDIO_CONFIG = {
  /** Native browser sample rate (almost always 48kHz) */
  INPUT_SAMPLE_RATE: 48_000,
  /** Whisper STT optimal sample rate */
  OUTPUT_SAMPLE_RATE: 16_000,
  /** Downsample ratio (48000 / 16000 = 3) */
  DOWNSAMPLE_RATIO: 3,
  /**
   * Duration of each audio chunk sent over WebSocket.
   * 250ms @ 16kHz = 4000 samples × 4 bytes = 16KB per chunk.
   */
  CHUNK_DURATION_MS: 250,
  OUTPUT_CHUNK_SAMPLES: 4_000, // 16000 * 0.25
  /**
   * Volume Gate RMS threshold.
   * Float32 audio is normalized [-1, +1].
   * 0.005 ≈ -46dBFS — effectively silent background noise.
   * Tune upward if you see false activations in quiet rooms.
   */
  RMS_SILENCE_THRESHOLD: 0.005,
} as const;

// ── Keep-Alive ────────────────────────────────────────────────
/** chrome.alarms name for the keep-alive heartbeat */
export const KEEP_ALIVE_ALARM_NAME = 'voicemeet-keepalive';
/** Fire every N seconds to prevent Service Worker from sleeping (MV3 limit: 30s) */
export const KEEP_ALIVE_INTERVAL_SECONDS = 20;

// ── WebSocket Reconnect ────────────────────────────────────────
export const WS_RECONNECT = {
  MAX_ATTEMPTS: 5,
  INITIAL_DELAY_MS: 1_000,
  MAX_DELAY_MS: 16_000,
  BACKOFF_MULTIPLIER: 2,
} as const;

// ── Storage Keys ──────────────────────────────────────────────
export const STORAGE_KEYS = {
  SESSION: 'voicemeet_session',
  SETTINGS: 'voicemeet_settings',
} as const;
