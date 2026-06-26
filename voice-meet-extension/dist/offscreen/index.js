let audioContext = null;
let sourceNode = null;
let workletNode = null;
let mediaStream = null;
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "START_OFFSCREEN_CAPTURE") {
    startCapture(message.streamId).then(() => sendResponse({ success: true })).catch((err) => sendResponse({ success: false, error: err.message }));
    return true;
  } else if (message.type === "STOP_OFFSCREEN_CAPTURE") {
    stopCapture();
    sendResponse({ success: true });
  }
});
async function startCapture(streamId) {
  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        mandatory: {
          chromeMediaSource: "tab",
          chromeMediaSourceId: streamId
        }
      },
      video: false
    });
    audioContext = new AudioContext();
    if (audioContext.state === "suspended") {
      await audioContext.resume();
    }
    const workletUrl = chrome.runtime.getURL("worklet/audioProcessor.worklet.js");
    await audioContext.audioWorklet.addModule(workletUrl);
    sourceNode = audioContext.createMediaStreamSource(mediaStream);
    workletNode = new AudioWorkletNode(audioContext, "voice-meet-audio-processor", {
      numberOfInputs: 1,
      numberOfOutputs: 0,
      channelCount: 2,
      channelCountMode: "explicit",
      channelInterpretation: "speakers"
    });
    workletNode.port.onmessage = (event) => {
      const { type, buffer, rms } = event.data;
      if (type === "audioChunk" && buffer) {
        const uint8 = new Uint8Array(buffer);
        let binaryString = "";
        const chunkSize = 8e3;
        for (let i = 0; i < uint8.length; i += chunkSize) {
          binaryString += String.fromCharCode.apply(null, Array.from(uint8.subarray(i, i + chunkSize)));
        }
        const base64 = btoa(binaryString);
        chrome.runtime.sendMessage({
          type: "OFFSCREEN_CHUNK",
          chunkBase64: base64,
          rms
        });
      } else if (type === "silence") {
        chrome.runtime.sendMessage({
          type: "OFFSCREEN_SILENCE",
          rms
        });
      }
    };
    sourceNode.connect(workletNode);
    sourceNode.connect(audioContext.destination);
    console.log("[Offscreen] Capture started");
  } catch (err) {
    console.error("[Offscreen] Error capturing audio:", err);
    throw err;
  }
}
function stopCapture() {
  console.log("[Offscreen] Stopping capture...");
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
    mediaStream.getTracks().forEach((t) => t.stop());
    mediaStream = null;
  }
  if (audioContext) {
    audioContext.close();
    audioContext = null;
  }
}
//# sourceMappingURL=index.js.map
