var __defProp = Object.defineProperty;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);
const OUTPUT_SAMPLE_RATE = 16e3;
const INPUT_SAMPLE_RATE = 48e3;
const DOWNSAMPLE_RATIO = INPUT_SAMPLE_RATE / OUTPUT_SAMPLE_RATE;
const CHUNK_SAMPLES = 4e3;
const RMS_SILENCE_THRESHOLD = 5e-4;
class AudioProcessorWorklet extends AudioWorkletProcessor {
  constructor() {
    super();
    /**
     * Accumulation buffer for downsampled 16kHz mono PCM.
     * We fill this until we have CHUNK_SAMPLES, then emit it.
     */
    __publicField(this, "outputBuffer");
    /** Current write position in outputBuffer */
    __publicField(this, "outputBufferOffset", 0);
    /**
     * Partial sum accumulator for the averaging decimation filter.
     * We accumulate DOWNSAMPLE_RATIO input samples, average them,
     * and write one output sample. This gives us simple anti-aliasing.
     */
    __publicField(this, "decimationAccum", 0);
    /** How many input samples have been accumulated so far */
    __publicField(this, "decimationCount", 0);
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
  process(inputs, _outputs, _params) {
    const input = inputs[0];
    if (!input || input.length === 0 || !input[0] || input[0].length === 0) {
      return true;
    }
    const leftChannel = input[0];
    const rightChannel = input.length > 1 ? input[1] : input[0];
    const frameCount = leftChannel.length;
    for (let i = 0; i < frameCount; i++) {
      const mono = (leftChannel[i] + rightChannel[i]) * 0.5;
      this.decimationAccum += mono;
      this.decimationCount++;
      if (this.decimationCount >= DOWNSAMPLE_RATIO) {
        const outputSample = this.decimationAccum / DOWNSAMPLE_RATIO;
        this.outputBuffer[this.outputBufferOffset++] = outputSample;
        this.decimationAccum = 0;
        this.decimationCount = 0;
        if (this.outputBufferOffset >= CHUNK_SAMPLES) {
          this.emitChunkIfActive();
          this.outputBufferOffset = 0;
        }
      }
    }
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
  emitChunkIfActive() {
    let sumOfSquares = 0;
    for (let i = 0; i < CHUNK_SAMPLES; i++) {
      sumOfSquares += this.outputBuffer[i] * this.outputBuffer[i];
    }
    const rms = Math.sqrt(sumOfSquares / CHUNK_SAMPLES);
    if (rms < RMS_SILENCE_THRESHOLD) {
      this.port.postMessage({ type: "silence", rms });
      return;
    }
    const transferBuffer = this.outputBuffer.buffer;
    this.port.postMessage(
      {
        type: "audioChunk",
        rms,
        // Float32Array view of the audio data (16kHz, mono, 4000 samples)
        buffer: transferBuffer
      },
      [transferBuffer]
      // <-- Transfer list: moves buffer, doesn't copy it
    );
    this.outputBuffer = new Float32Array(CHUNK_SAMPLES);
  }
}
registerProcessor("voice-meet-audio-processor", AudioProcessorWorklet);
//# sourceMappingURL=audioProcessor.worklet.js.map
