// ============================================================
// worklet/audioProcessor.worklet.ts
//
// Runs inside Chrome's AudioWorklet thread (separate from main
// thread AND from the Service Worker — zero blocking risk).
//
// Responsibilities:
//   1. Stereo → Mono downmix (average L + R channels)
//   2. 48kHz → 16kHz downsampling (ratio = 3) via averaging
//      decimation — provides a basic anti-aliasing low-pass effect
//   3. Volume Gate: compute RMS of each output chunk and drop
//      silent chunks before they ever reach the WebSocket
//   4. Accumulate 16kHz samples until we have exactly
//      CHUNK_SAMPLES (4000 samples = 250ms) then post to SW
// ============================================================

// AudioWorklet runs in an isolated scope — no imports allowed.
// Constants are inlined manually (cannot use shared/constants.ts).

/** Target sample rate for Groq Whisper */
const OUTPUT_SAMPLE_RATE = 16_000;

/** Browser native sample rate (always 48kHz in practice) */
const INPUT_SAMPLE_RATE = 48_000;

/** Exact integer downsampling ratio: 48000 / 16000 = 3 */
const DOWNSAMPLE_RATIO = INPUT_SAMPLE_RATE / OUTPUT_SAMPLE_RATE; // = 3

/**
 * Number of 16kHz samples per emitted chunk.
 * 4000 samples × (1/16000 sec/sample) = 250ms per chunk.
 * This is the granularity at which data is sent over WebSocket.
 */
const CHUNK_SAMPLES = 4_000;

/**
 * RMS Volume Gate threshold.
 * Audio is normalized to [-1.0, +1.0].
 * 0.005 ≈ -46 dBFS — below this is treated as silence.
 *
 * TUNING GUIDE:
 *   - Too low  → silent chunks leak through, wastes bandwidth
 *   - Too high → quiet speech gets dropped, transcription gaps
 * Adjust based on your environment (quiet room vs noisy office).
 */
const RMS_SILENCE_THRESHOLD = 0.0005;

/**
 * Minimum consecutive non-silent chunks before we reset the
 * "speaking" gate. Prevents single loud transients from triggering.
 * (1 = no hysteresis, fine for MVP)
 */
const MIN_ACTIVE_CHUNKS = 1;

class AudioProcessorWorklet extends AudioWorkletProcessor {
  /**
   * Accumulation buffer for downsampled 16kHz mono PCM.
   * We fill this until we have CHUNK_SAMPLES, then emit it.
   */
  private outputBuffer: Float32Array;
  /** Current write position in outputBuffer */
  private outputBufferOffset: number = 0;

  /**
   * Partial sum accumulator for the averaging decimation filter.
   * We accumulate DOWNSAMPLE_RATIO input samples, average them,
   * and write one output sample. This gives us simple anti-aliasing.
   */
  private decimationAccum: number = 0;
  /** How many input samples have been accumulated so far */
  private decimationCount: number = 0;

  constructor() {
    super();
    this.outputBuffer = new Float32Array(CHUNK_SAMPLES);
  }

  /**
   * Core audio processing callback — called by Chrome ~every 128 samples
   * (at 48kHz, that's ~2.67ms per call). Must be synchronous and fast.
   *
   * @param inputs  Array of input channels. inputs[0] is our captured tab audio.
   *                inputs[0][0] = Left channel, inputs[0][1] = Right channel.
   * @param _outputs Not used — we're a pure consumer, not a producer.
   * @param _params  AudioParam data — not used.
   * @returns true to keep the node alive (false would disconnect it)
   */
  process(
    inputs: Float32Array[][],
    _outputs: Float32Array[][],
    _params: Record<string, Float32Array>
  ): boolean {
    const input = inputs[0];

    // Guard: no audio connected (e.g., tab muted, source not ready)
    if (!input || input.length === 0 || !input[0] || input[0].length === 0) {
      return true;
    }

    const leftChannel  = input[0];                          // always present
    const rightChannel = input.length > 1 ? input[1] : input[0]; // fallback to mono
    const frameCount   = leftChannel.length;                // always 128 in Chrome

    // ── Step 1: Process each input sample ─────────────────────
    for (let i = 0; i < frameCount; i++) {
      // ── 1a. Stereo → Mono downmix ─────────────────────────
      // Average L and R to get mono. This prevents the
      // output from being 3dB too loud vs. true mono sum.
      const mono = (leftChannel[i] + rightChannel[i]) * 0.5;

      // ── 1b. Averaging Decimation (48kHz → 16kHz) ──────────
      // Accumulate DOWNSAMPLE_RATIO (=3) consecutive input samples,
      // then emit their average as a single output sample.
      // Averaging acts as a crude low-pass filter, reducing
      // aliasing from high-frequency content above 8kHz.
      this.decimationAccum += mono;
      this.decimationCount++;

      if (this.decimationCount >= DOWNSAMPLE_RATIO) {
        // Emit one averaged output sample
        const outputSample = this.decimationAccum / DOWNSAMPLE_RATIO;
        this.outputBuffer[this.outputBufferOffset++] = outputSample;

        // Reset decimation state for next group
        this.decimationAccum = 0;
        this.decimationCount = 0;

        // ── Step 2: Check if output chunk is full ────────────
        if (this.outputBufferOffset >= CHUNK_SAMPLES) {
          this.emitChunkIfActive();
          // Reset buffer for next 250ms window
          this.outputBufferOffset = 0;
        }
      }
    }

    // Return true to keep this AudioWorkletNode alive
    return true;
  }

  /**
   * Computes the RMS (Root Mean Square) of the current output buffer,
   * applies the Volume Gate, and posts the chunk to the Service Worker
   * if the chunk is loud enough to contain speech.
   *
   * RMS formula: sqrt( (1/N) × Σ(x_i²) )
   *
   * The chunk is transferred (zero-copy) using Transferable ownership,
   * which avoids cloning 16KB of data on every call.
   */
  private emitChunkIfActive(): void {
    // ── Step 3: Volume Gate — compute RMS ─────────────────────
    let sumOfSquares = 0;
    for (let i = 0; i < CHUNK_SAMPLES; i++) {
      sumOfSquares += this.outputBuffer[i] * this.outputBuffer[i];
    }
    const rms = Math.sqrt(sumOfSquares / CHUNK_SAMPLES);

    // Drop silent chunks — saves bandwidth, reduces noise to STT
    if (rms < RMS_SILENCE_THRESHOLD) {
      // Post a lightweight "silence" message so SW can track VAD state
      // without sending the actual audio data
      this.port.postMessage({ type: 'silence', rms });
      return;
    }

    // ── Step 4: Transfer chunk to Service Worker ──────────────
    // .buffer is the underlying ArrayBuffer of the Float32Array.
    // Transferring it gives ownership to the receiving thread —
    // zero-copy, O(1) performance regardless of chunk size.
    const transferBuffer = this.outputBuffer.buffer;

    this.port.postMessage(
      {
        type: 'audioChunk',
        rms,
        // Float32Array view of the audio data (16kHz, mono, 4000 samples)
        buffer: transferBuffer,
      },
      [transferBuffer] // <-- Transfer list: moves buffer, doesn't copy it
    );

    // IMPORTANT: After transfer, this.outputBuffer.buffer is detached.
    // Allocate a fresh buffer for the next chunk immediately.
    this.outputBuffer = new Float32Array(CHUNK_SAMPLES);
  }
}

// Register this processor under the name we'll use in audioCapture.ts
// when calling: audioContext.audioWorklet.addModule(...)
registerProcessor('voice-meet-audio-processor', AudioProcessorWorklet);
