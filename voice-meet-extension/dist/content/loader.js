// public/content/loader.js
// Chrome Manifest V3 content_scripts do not support ES Modules natively yet.
// Since Vite builds our content script as an ES Module (with dynamic imports to chunks),
// we use this plain JS loader to dynamically import the compiled module.

(async () => {
  try {
    const src = chrome.runtime.getURL("content/index.js");
    await import(src);
  } catch (e) {
    console.error("[VoiceMeetAI] Loader error:", e);
  }
})();
