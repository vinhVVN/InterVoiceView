// ============================================================
// background/audioCapture.ts
//
// Manages the full audio capture lifecycle using chrome.tabCapture:
//
//   chrome.tabCapture.capture()
//     → MediaStream (raw tab audio, 48kHz stereo)
//       → AudioContext
//         → MediaStreamSourceNode
//           → AudioWorkletNode ('voice-meet-audio-processor')
//             → port.onmessage → callback(Float32Array chunk)
//
// The AudioWorklet runs in Chrome's audio thread, so the main
// Service Worker thread is NEVER blocked during audio processing.
// ============================================================

import { AUDIO_CONFIG } from '../shared/constants';

// ── Types ────────────────────────────────────────────────────

/** Callback invoked for each non-silent 250ms audio chunk */
export type AudioChunkCallback = (chunk: ArrayBuffer) => void;

/** Callback invoked when a silence period is detected */
export type SilenceCallback = (rms: number) => void;

/**
 * Handle returned by startAudioCapture, used to cleanly stop
 * all audio resources when the user clicks Stop.
 */
export interface AudioCaptureHandle {
  /** Stops the MediaStream, closes AudioContext, destroys worklet */
  stop: () => void;
  /** The captured MediaStream (kept for reference / debugging) */
  stream: MediaStream;
}

// ── State ─────────────────────────────────────────────────────
let activeCaptureHandle: AudioCaptureHandle | null = null;

// ── Main capture function ──────────────────────────────────────

/**
 * Starts capturing audio from the currently active tab using
 * chrome.tabCapture, sets up the audio processing pipeline,
 * and invokes `onChunk` for each non-silent 250ms PCM buffer.
 *
 * IMPORTANT: Must be called from the Service Worker context.
 * chrome.tabCapture requires an active tab gesture (user interaction).
 *
 * @param onChunk    Called with each 16kHz mono Float32 ArrayBuffer
 * @param onSilence  Called when the worklet detects silence (optional)
 * @returns          A handle to stop the capture cleanly
 * @throws           If tabCapture is denied or AudioWorklet fails to load
 */
export async function startAudioCapture(
  onChunk: AudioChunkCallback,
  onSilence?: SilenceCallback
): Promise<AudioCaptureHandle> {
  // Prevent duplicate captures (e.g., user double-clicks Start)
  if (activeCaptureHandle) {
    console.warn('[AudioCapture] Already capturing — stopping previous session first.');
    activeCaptureHandle.stop();
    activeCaptureHandle = null;
  }

  // ── Step 1: Request tab audio via chrome.tabCapture ──────────
  //
  // tabCapture captures the OUTPUT of the tab (what the speaker plays),
  // NOT the microphone. This means we capture the interviewer/speaker's
  // voice coming through the browser, which is exactly what we want.
  //
  // audio: true  — capture audio track
  // video: false — we don't need video, keeps resource usage minimal
  const stream = await captureCurrentTab();

  // ── Step 2: Create AudioContext at native sample rate ────────
  //
  // We intentionally do NOT set sampleRate here — let it default to
  // the system/tab rate (usually 48kHz). Forcing 16kHz in AudioContext
  // can cause quality issues on some hardware. The downsampling happens
  // inside the AudioWorklet instead.
  const audioContext = new AudioContext();

  console.log(`[AudioCapture] AudioContext sample rate: ${audioContext.sampleRate}Hz`);
  // If this is ever not 48kHz, the DOWNSAMPLE_RATIO in the worklet
  // would need to be recalculated. Log it for debugging.

  // ── Step 3: Load the AudioWorklet module ────────────────────
  //
  // The worklet file must be served from the extension's origin.
  // It's registered in manifest.json under web_accessible_resources.
  // chrome.runtime.getURL resolves to something like:
  //   chrome-extension://<id>/worklet/audioProcessor.worklet.js
  const workletUrl = chrome.runtime.getURL('worklet/audioProcessor.worklet.js');

  try {
    await audioContext.audioWorklet.addModule(workletUrl);
  } catch (err) {
    // Clean up stream before re-throwing
    stream.getTracks().forEach(t => t.stop());
    await audioContext.close();
    throw new Error(`[AudioCapture] Failed to load AudioWorklet: ${err}`);
  }

  // ── Step 4: Build the audio graph ────────────────────────────
  //
  // MediaStreamSource → AudioWorkletNode → (no destination needed)
  //
  // We DON'T connect to audioContext.destination because we don't
  // want the captured audio to play back through the user's speakers
  // (that would cause echo / feedback).

  // Source node wraps the MediaStream
  const sourceNode = audioContext.createMediaStreamSource(stream);

  // Worklet node runs our processor in the audio thread
  const workletNode = new AudioWorkletNode(
    audioContext,
    'voice-meet-audio-processor',
    {
      // Number of input channels we'll process.
      // tabCapture gives stereo (2ch), the worklet downmixes to mono.
      numberOfInputs: 1,
      numberOfOutputs: 0,         // no audio output needed
      channelCount: 2,            // request stereo input
      channelCountMode: 'explicit',
      channelInterpretation: 'speakers',
    }
  );

  // ── Step 5: Wire up message handler from worklet ─────────────
  //
  // The AudioWorklet posts messages here via this.port.postMessage().
  // Each message is either:
  //   { type: 'audioChunk', buffer: ArrayBuffer, rms: number }
  //   { type: 'silence',    rms: number }
  workletNode.port.onmessage = (event: MessageEvent) => {
    const { type, buffer, rms } = event.data as {
      type: 'audioChunk' | 'silence';
      buffer?: ArrayBuffer;
      rms: number;
    };

    if (type === 'audioChunk' && buffer) {
      // Non-silent chunk — forward to WebSocket sender
      onChunk(buffer);
    } else if (type === 'silence') {
      // Inform the caller about silence (used by wsClient for VAD state)
      onSilence?.(rms);
    }
  };

  // Handle worklet errors (e.g., buffer overrun, uncaught exception)
  workletNode.port.onmessageerror = (event) => {
    console.error('[AudioCapture] WorkletNode message error:', event);
  };

  // Connect the audio graph:  source → worklet
  sourceNode.connect(workletNode);

  // ── Step 6: Handle stream track ending unexpectedly ──────────
  //
  // This fires if the user navigates away, closes the tab, or
  // Chrome terminates the capture (e.g., another extension takes over).
  const audioTrack = stream.getAudioTracks()[0];
  audioTrack.addEventListener('ended', () => {
    console.warn('[AudioCapture] Audio track ended unexpectedly — cleaning up.');
    handle.stop();
    // The Service Worker's state machine will detect the stopped state
    // and trigger a reconnect / error notification to the user.
  });

  // ── Step 7: Build and return the stop handle ─────────────────
  const handle: AudioCaptureHandle = {
    stream,
    stop: () => {
      console.log('[AudioCapture] Stopping audio capture...');

      // 1. Disconnect the audio graph to stop processing
      try { sourceNode.disconnect(); } catch (_) {}
      try { workletNode.port.close(); } catch (_) {}
      try { workletNode.disconnect(); } catch (_) {}

      // 2. Stop all tracks on the MediaStream
      //    This is critical — without this, Chrome shows the
      //    "recording" indicator in the tab icon indefinitely.
      stream.getTracks().forEach(track => {
        track.stop();
        console.log(`[AudioCapture] Stopped track: ${track.kind} (${track.label})`);
      });

      // 3. Close the AudioContext to release audio hardware
      audioContext.close().catch(err =>
        console.warn('[AudioCapture] Error closing AudioContext:', err)
      );

      activeCaptureHandle = null;
      console.log('[AudioCapture] Audio capture fully stopped.');
    },
  };

  activeCaptureHandle = handle;
  console.log('[AudioCapture] Audio capture started successfully.');
  return handle;
}

/**
 * Stops any currently active audio capture session.
 * Safe to call even if no capture is active.
 */
export function stopAudioCapture(): void {
  if (activeCaptureHandle) {
    activeCaptureHandle.stop();
    activeCaptureHandle = null;
  }
}

// ── Private Helpers ───────────────────────────────────────────

/**
 * Wraps chrome.tabCapture.capture() in a Promise.
 *
 * chrome.tabCapture is a PRIVILEGED API:
 *   - Can only be called from a Service Worker or background page
 *   - Requires the user to have interacted with the extension popup
 *     (the "user gesture" requirement)
 *   - Only ONE tab can be captured at a time per extension
 *
 * @throws If chrome.runtime.lastError is set (permission denied, tab not capturable)
 */
function captureCurrentTab(): Promise<MediaStream> {
  return new Promise((resolve, reject) => {
    chrome.tabCapture.capture(
      {
        audio: true,
        video: false,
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
              '[AudioCapture] tabCapture returned null stream. ' +
              'Ensure the tab has active audio and the user has granted permission.'
            )
          );
          return;
        }

        const audioTracks = stream.getAudioTracks();
        if (audioTracks.length === 0) {
          reject(new Error('[AudioCapture] MediaStream has no audio tracks.'));
          return;
        }

        console.log(
          `[AudioCapture] Tab captured. Audio tracks: ${audioTracks.length}`,
          audioTracks.map(t => ({ label: t.label, state: t.readyState }))
        );

        resolve(stream);
      }
    );
  });
}
