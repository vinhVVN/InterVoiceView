// src/popup/index.tsx — Popup UI entry point (Phase 5 stub)
import React from 'react';
import { createRoot } from 'react-dom/client';

// Minimal placeholder — full UI will be built in Phase 5
function Popup() {
  const [status, setStatus] = React.useState<'idle' | 'capturing'>('idle');

  const handleToggle = async () => {
    if (status === 'idle') {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      chrome.runtime.sendMessage({ type: 'START_CAPTURE', tabId: tab.id });
      setStatus('capturing');
    } else {
      chrome.runtime.sendMessage({ type: 'STOP_CAPTURE' });
      setStatus('idle');
    }
  };

  return (
    <div style={{
      width: 200, padding: 16, fontFamily: 'sans-serif',
      background: '#0f172a', color: '#f1f5f9', borderRadius: 8
    }}>
      <h2 style={{ margin: '0 0 12px', fontSize: 14, color: '#818cf8' }}>
        🎙️ Voice Meet AI
      </h2>
      <button
        id="btn-toggle"
        onClick={handleToggle}
        style={{
          width: '100%', padding: '8px 0', borderRadius: 6,
          border: 'none', cursor: 'pointer', fontWeight: 600,
          background: status === 'idle' ? '#6366f1' : '#ef4444',
          color: '#fff', fontSize: 13,
        }}
      >
        {status === 'idle' ? '▶ Start Listening' : '■ Stop'}
      </button>
      <p style={{ fontSize: 11, color: '#64748b', marginTop: 8, textAlign: 'center' }}>
        Status: <strong style={{ color: status === 'capturing' ? '#10b981' : '#94a3b8' }}>
          {status.toUpperCase()}
        </strong>
      </p>
    </div>
  );
}

const root = createRoot(document.getElementById('root')!);
root.render(<Popup />);
