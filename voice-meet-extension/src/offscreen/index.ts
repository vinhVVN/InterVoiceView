// ============================================================
// offscreen/index.ts
//
// This script runs in a hidden Offscreen Document. It has access
// to DOM APIs like navigator.mediaDevices and AudioContext.
// It receives a streamId from the Service Worker, captures the audio,
// processes it using AudioWorklet, and sends base64 encoded chunks
// back to the Service Worker.
// ============================================================

let audioContext: AudioContext | null = null;
let sourceNode: MediaStreamAudioSourceNode | null = null;
let workletNode: AudioWorkletNode | null = null;
let mediaStream: MediaStream | null = null;

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'START_OFFSCREEN_CAPTURE') {
    startCapture(message.streamId)
      .then(() => sendResponse({ success: true }))
      .catch((err) => sendResponse({ success: false, error: err.message }));
    return true; // async response
  } else if (message.type === 'STOP_OFFSCREEN_CAPTURE') {
    stopCapture();
    sendResponse({ success: true });
  }
});

async function startCapture(streamId: string) {
  try {
    // 1. Get the media stream using the streamId provided by tabCapture
    mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        mandatory: {
          chromeMediaSource: 'tab',
          chromeMediaSourceId: streamId,
        },
      } as any,
      video: false,
    });

    // 2. Setup AudioContext and AudioWorklet
    audioContext = new AudioContext();
    if (audioContext.state === 'suspended') {
      await audioContext.resume();
    }
    
    // The worklet URL is available via getURL
    const workletUrl = chrome.runtime.getURL('worklet/audioProcessor.worklet.js');
    await audioContext.audioWorklet.addModule(workletUrl);

    sourceNode = audioContext.createMediaStreamSource(mediaStream);

    workletNode = new AudioWorkletNode(audioContext, 'voice-meet-audio-processor', {
      numberOfInputs: 1,
      numberOfOutputs: 0,
      channelCount: 2,
      channelCountMode: 'explicit',
      channelInterpretation: 'speakers',
    });

    workletNode.port.onmessage = (event) => {
      const { type, buffer, rms } = event.data;

      if (type === 'audioChunk' && buffer) {
        // Convert ArrayBuffer (Float32) to Base64 to send via chrome.runtime.sendMessage
        // We use Uint8Array to encode bytes to Base64
        const uint8 = new Uint8Array(buffer);
        let binaryString = '';
        // Using batch push or standard approach for base64:
        // for very large arrays, btoa(String.fromCharCode.apply) can throw.
        // But 16000 bytes is safe.
        const chunkSize = 8000;
        for (let i = 0; i < uint8.length; i += chunkSize) {
          binaryString += String.fromCharCode.apply(null, Array.from(uint8.subarray(i, i + chunkSize)));
        }
        const base64 = btoa(binaryString);

        chrome.runtime.sendMessage({
          type: 'OFFSCREEN_CHUNK',
          chunkBase64: base64,
          rms
        });
      } else if (type === 'silence') {
        chrome.runtime.sendMessage({
          type: 'OFFSCREEN_SILENCE',
          rms
        });
      }
    };

    sourceNode.connect(workletNode);
    // CRITICAL FIX: Pass the audio back to the system speakers so the user can hear it!
    sourceNode.connect(audioContext.destination);
    
    console.log('[Offscreen] Capture started');

  } catch (err) {
    console.error('[Offscreen] Error capturing audio:', err);
    throw err;
  }
}

function stopCapture() {
  console.log('[Offscreen] Stopping capture...');
  if (sourceNode) {
    sourceNode.disconnect();
    sourceNode = null;
  }
  if (workletNode) {
    workletNode.port.close();
    workletNode.disconnect();
    workletNode = null;
  }
  if (mediaStream) {
    mediaStream.getTracks().forEach(t => t.stop());
    mediaStream = null;
  }
  if (audioContext) {
    audioContext.close();
    audioContext = null;
  }
}
