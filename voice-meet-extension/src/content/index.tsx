import React from 'react';
import { createRoot } from 'react-dom/client';
import FloatingOverlay from './FloatingOverlay';

// ============================================================
// content/index.tsx
//
// The entry point for the content script. It runs in the context
// of Google Meet, Zoom, etc.
// 
// Uses Shadow DOM to strictly isolate our UI's styling from
// the host page, ensuring no CSS bleeding in either direction.
// ============================================================

console.log('[VoiceMeetAI] Content script injected and waiting for trigger.');

function injectOverlay() {
  // Prevent duplicate injections
  if (document.getElementById('voice-meet-ai-host')) return;

  // 1. Create the Host Element
  const hostDiv = document.createElement('div');
  hostDiv.id = 'voice-meet-ai-host';
  // Fix the host to the viewport so the overlay can move anywhere
  hostDiv.style.position = 'fixed';
  hostDiv.style.top = '0';
  hostDiv.style.left = '0';
  hostDiv.style.width = '100vw';
  hostDiv.style.height = '100vh';
  // Allow clicks to pass through the empty areas of the host div
  // so the user can still click on Google Meet buttons!
  hostDiv.style.pointerEvents = 'none'; 
  hostDiv.style.zIndex = '2147483647'; // Maximum possible z-index
  document.body.appendChild(hostDiv);

  // 2. Attach Shadow DOM
  const shadowRoot = hostDiv.attachShadow({ mode: 'open' });

  // 3. Inject Compiled CSS
  // Manifest V3 allows us to get URLs of web_accessible_resources
  const styleLink = document.createElement('link');
  styleLink.rel = 'stylesheet';
  styleLink.href = chrome.runtime.getURL('content/overlay.css');
  shadowRoot.appendChild(styleLink);

  // 4. Create React Mount Point
  const reactRootDiv = document.createElement('div');
  reactRootDiv.id = 'react-root';
  // Re-enable pointer events ONLY for the React root so dragging works
  reactRootDiv.style.pointerEvents = 'auto';
  shadowRoot.appendChild(reactRootDiv);

  // 5. Render React
  const root = createRoot(reactRootDiv);
  root.render(<FloatingOverlay />);
}

// Inject immediately on load
injectOverlay();
