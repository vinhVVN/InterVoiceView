// src/content/index.tsx — Content Script entry point (Phase 5 stub)
// Injected into Google Meet, Zoom, Teams pages.
// Full overlay UI will be built in Phase 5.

import { BackgroundToContentMessage } from '../shared/types';

console.log('[VoiceMeet] Content script loaded.');

// Listen for messages from Service Worker and log them
// (full UI rendering will be added in Phase 5)
chrome.runtime.onMessage.addListener((message: BackgroundToContentMessage) => {
  console.log('[VoiceMeet Content] Received:', message.type, message.payload);

  switch (message.type) {
    case 'STATE_CHANGED':
      console.log('[VoiceMeet] State →', message.payload?.state);
      break;
    case 'TRANSCRIPT_CHUNK':
      console.log('[VoiceMeet] Transcript:', message.payload?.text);
      break;
    case 'LLM_TOKEN':
      process.stdout?.write?.(message.payload?.text ?? '');
      break;
    case 'LLM_DONE':
      console.log('\n[VoiceMeet] LLM stream complete.');
      break;
    case 'ERROR':
      console.error('[VoiceMeet] Error:', message.payload?.error);
      break;
  }
});
