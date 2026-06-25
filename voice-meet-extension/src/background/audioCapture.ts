// ============================================================
// background/audioCapture.ts
//
// In Manifest V3, Service Workers cannot capture MediaStreams.
// We use chrome.tabCapture.getMediaStreamId() in the SW,
// then create an Offscreen Document to receive the streamId,
// run the AudioContext + AudioWorklet, and send chunks back.
// ============================================================

export type AudioChunkCallback = (chunk: ArrayBuffer) => void;
export type SilenceCallback = (rms: number) => void;

export interface AudioCaptureHandle {
  stop: () => void;
}

let activeCaptureHandle: AudioCaptureHandle | null = null;
let chunkCallback: AudioChunkCallback | null = null;
let silenceCallback: SilenceCallback | null = null;

// Listen for messages FROM the offscreen document
chrome.runtime.onMessage.addListener((message) => {
  if (message.type === 'OFFSCREEN_CHUNK' && chunkCallback) {
    // Decode base64 to ArrayBuffer
    const binaryString = atob(message.chunkBase64);
    const bytes = new Uint8Array(binaryString.length);
    for (let i = 0; i < binaryString.length; i++) {
      bytes[i] = binaryString.charCodeAt(i);
    }
    chunkCallback(bytes.buffer);
  } else if (message.type === 'OFFSCREEN_SILENCE' && silenceCallback) {
    silenceCallback(message.rms);
  }
});

export async function startAudioCapture(
  tabId: number,
  onChunk: AudioChunkCallback,
  onSilence?: SilenceCallback
): Promise<AudioCaptureHandle> {
  if (activeCaptureHandle) {
    console.warn('[AudioCapture] Already capturing — stopping previous session first.');
    activeCaptureHandle.stop();
  }

  chunkCallback = onChunk;
  if (onSilence) silenceCallback = onSilence;

  // 1. Get stream ID for the active tab
  const streamId = await new Promise<string>((resolve, reject) => {
    chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }, (id) => {
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else if (!id) reject(new Error("No stream ID returned"));
      else resolve(id);
    });
  });

  // 2. Create offscreen document if it doesn't exist
  const hasOffscreen = await chrome.offscreen.hasDocument();
  if (!hasOffscreen) {
    await chrome.offscreen.createDocument({
      url: 'offscreen/index.html',
      reasons: [chrome.offscreen.Reason.USER_MEDIA],
      justification: 'Capture tab audio for AI transcriptions'
    });
  }

  // 3. Command the offscreen doc to start capturing
  const response = await chrome.runtime.sendMessage({
    type: 'START_OFFSCREEN_CAPTURE',
    streamId
  });

  if (!response?.success) {
    throw new Error(response?.error || 'Failed to start offscreen capture');
  }

  console.log('[AudioCapture] Offscreen capture started successfully.');

  const handle: AudioCaptureHandle = {
    stop: async () => {
      console.log('[AudioCapture] Stopping offscreen capture...');
      
      // Tell offscreen to stop
      try {
        await chrome.runtime.sendMessage({ type: 'STOP_OFFSCREEN_CAPTURE' });
      } catch (err) {
        // Ignore if offscreen already closed
      }
      
      // Close offscreen document
      try {
        await chrome.offscreen.closeDocument();
      } catch (err) {
        // Ignore
      }

      chunkCallback = null;
      silenceCallback = null;
      activeCaptureHandle = null;
      console.log('[AudioCapture] Audio capture fully stopped.');
    }
  };

  activeCaptureHandle = handle;
  return handle;
}

export function stopAudioCapture(): void {
  if (activeCaptureHandle) {
    activeCaptureHandle.stop();
  }
}
