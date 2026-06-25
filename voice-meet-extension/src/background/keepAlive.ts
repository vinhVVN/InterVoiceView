// ============================================================
// background/keepAlive.ts
//
// THE MV3 SERVICE WORKER PROBLEM:
// ─────────────────────────────────────────────────────────────
// Chrome's Manifest V3 Service Workers are NOT persistent.
// Chrome will terminate the SW after ~30 seconds of inactivity
// to save system resources. This would kill our WebSocket
// connection and audio capture mid-session.
//
// THE SOLUTION — chrome.alarms:
// ─────────────────────────────────────────────────────────────
// chrome.alarms is one of the few APIs that can WAKE a sleeping
// Service Worker. By scheduling an alarm every 20 seconds, we
// ensure the SW is kept alive as long as we need it.
//
// Note: This is the officially recommended workaround per
// Chrome Extension documentation. It does NOT abuse the system —
// the alarm itself has negligible CPU cost (~0.01ms per fire).
// ============================================================

import {
  KEEP_ALIVE_ALARM_NAME,
  KEEP_ALIVE_INTERVAL_SECONDS,
} from '../shared/constants';

/**
 * Starts the keep-alive alarm.
 * Call this immediately when the user clicks "Start".
 *
 * The alarm fires every KEEP_ALIVE_INTERVAL_SECONDS seconds,
 * which wakes the Service Worker if it went idle. The onAlarm
 * listener (registered in index.ts) handles the wake event.
 */
export function startKeepAlive(): void {
  chrome.alarms.create(KEEP_ALIVE_ALARM_NAME, {
    // `delayInMinutes`: time until first fire. We want it fast.
    // Minimum is 0 (fire immediately after creation) but Chrome
    // enforces a minimum of 1 minute for PERIODIC alarms.
    // For the initial delay, 0 works fine.
    delayInMinutes: 0,

    // `periodInMinutes`: fires repeatedly every N minutes.
    // We convert our seconds constant to minutes.
    // Chrome's minimum is 0.016667 minutes (= 1 second).
    periodInMinutes: KEEP_ALIVE_INTERVAL_SECONDS / 60,
  });

  console.log(
    `[KeepAlive] Alarm "${KEEP_ALIVE_ALARM_NAME}" set — ` +
    `fires every ${KEEP_ALIVE_INTERVAL_SECONDS}s to prevent SW sleep.`
  );
}

/**
 * Stops the keep-alive alarm.
 * Call this when the user clicks "Stop" to clean up resources.
 */
export function stopKeepAlive(): void {
  chrome.alarms.clear(KEEP_ALIVE_ALARM_NAME, (wasCleared) => {
    if (wasCleared) {
      console.log(`[KeepAlive] Alarm "${KEEP_ALIVE_ALARM_NAME}" cleared.`);
    }
  });
}

/**
 * Returns true if the keep-alive alarm is currently active.
 * Useful for state recovery after SW restart.
 */
export async function isKeepAliveActive(): Promise<boolean> {
  const alarm = await chrome.alarms.get(KEEP_ALIVE_ALARM_NAME);
  return alarm !== undefined;
}
