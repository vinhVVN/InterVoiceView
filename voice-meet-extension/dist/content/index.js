console.log("[VoiceMeet] Content script loaded.");
chrome.runtime.onMessage.addListener((message) => {
  var _a, _b, _c, _d, _e, _f;
  console.log("[VoiceMeet Content] Received:", message.type, message.payload);
  switch (message.type) {
    case "STATE_CHANGED":
      console.log("[VoiceMeet] State →", (_a = message.payload) == null ? void 0 : _a.state);
      break;
    case "TRANSCRIPT_CHUNK":
      console.log("[VoiceMeet] Transcript:", (_b = message.payload) == null ? void 0 : _b.text);
      break;
    case "LLM_TOKEN":
      (_e = (_c = process.stdout) == null ? void 0 : _c.write) == null ? void 0 : _e.call(_c, ((_d = message.payload) == null ? void 0 : _d.text) ?? "");
      break;
    case "LLM_DONE":
      console.log("\n[VoiceMeet] LLM stream complete.");
      break;
    case "ERROR":
      console.error("[VoiceMeet] Error:", (_f = message.payload) == null ? void 0 : _f.error);
      break;
  }
});
//# sourceMappingURL=index.js.map
