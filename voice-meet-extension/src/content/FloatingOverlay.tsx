import React, { useState, useEffect, useRef } from 'react';
import { BackgroundToContentMessage, ExtensionState } from '../shared/types';
import SuggestionPanel from './SuggestionPanel';

export default function FloatingOverlay() {
  // Draggable state
  const [position, setPosition] = useState({ x: 24, y: 24 });
  const [isDragging, setIsDragging] = useState(false);
  const dragOffset = useRef({ x: 0, y: 0 });

  // Data state
  const [isVisible, setIsVisible] = useState(false);
  const [state, setState] = useState<ExtensionState>('IDLE');
  const [transcript, setTranscript] = useState('');
  const [suggestion, setSuggestion] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [debugMsg, setDebugMsg] = useState(''); // New debug state

  // Listen to Service Worker messages
  useEffect(() => {
    const handleMessage = (message: BackgroundToContentMessage) => {
      switch (message.type) {
        case 'STATE_CHANGED':
          if (message.payload?.state) setState(message.payload.state);
          break;
        case 'TRANSCRIPT_CHUNK':
          if (message.payload?.data) {
            setTranscript(message.payload.data);
            // Clear previous suggestion immediately when new transcript arrives
            setSuggestion(''); 
          }
          break;
        case 'LLM_TOKEN':
          if (message.payload?.data) {
            setSuggestion(prev => prev + message.payload.data);
          }
          setIsGenerating(true);
          break;
        case 'LLM_DONE':
          setIsGenerating(false);
          break;
        case 'SHOW_OVERLAY':
          setIsVisible(true);
          setDebugMsg('');
          break;
        case 'HIDE_OVERLAY':
          setIsVisible(false);
          // Optional: clear transcript/suggestion when hidden
          setTranscript('');
          setSuggestion('');
          setDebugMsg('');
          break;
        case 'ERROR':
          console.error('[VoiceMeet] UI Error:', message.payload?.error);
          setDebugMsg(message.payload?.error || 'An error occurred.');
          break;
      }
    };
    
    chrome.runtime.onMessage.addListener(handleMessage);
    
    // Auto-ping SW to sync initial state
    chrome.runtime.sendMessage({ type: 'PING' }, (response) => {
      if (response?.state) setState(response.state);
    });

    return () => chrome.runtime.onMessage.removeListener(handleMessage);
  }, []);

  // --- Dragging Logic ---
  const onMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    // Only allow dragging by left click
    if (e.button !== 0) return;
    setIsDragging(true);
    dragOffset.current = {
      x: e.clientX - position.x,
      y: e.clientY - position.y
    };
  };

  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      if (!isDragging) return;
      
      // Calculate new position and keep it within viewport bounds
      const newX = e.clientX - dragOffset.current.x;
      const newY = e.clientY - dragOffset.current.y;
      
      // Basic clamping to prevent dragging fully off-screen
      const maxX = window.innerWidth - 350; // panel width
      const maxY = window.innerHeight - 50;  // header height
      
      setPosition({
        x: Math.max(0, Math.min(newX, maxX)),
        y: Math.max(0, Math.min(newY, maxY))
      });
    };
    
    const onMouseUp = () => setIsDragging(false);

    if (isDragging) {
      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseup', onMouseUp);
      // Disable text selection on body while dragging
      document.body.style.userSelect = 'none';
    } else {
      document.body.style.userSelect = '';
    }

    return () => {
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
      document.body.style.userSelect = '';
    };
  }, [isDragging]);

  // Don't render the UI if not visible
  if (!isVisible) return null;

  return (
    <div 
      style={{
        position: 'absolute',
        left: position.x,
        top: position.y,
        width: '360px',
        backgroundColor: '#1e293b', /* slate-800 */
        borderRadius: '12px',
        boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.7), 0 0 0 1px rgba(255,255,255,0.1)',
        color: '#f8fafc',
        fontFamily: 'Inter, system-ui, -apple-system, sans-serif',
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
        zIndex: 999999,
        // Smooth scaling when appearing
        animation: 'fadeIn 0.2s ease-out'
      }}
    >
      {/* Draggable Header */}
      <div 
        onMouseDown={onMouseDown}
        style={{
          padding: '10px 16px',
          backgroundColor: '#0f172a', /* slate-900 */
          cursor: isDragging ? 'grabbing' : 'grab',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          borderBottom: '1px solid #334155'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <div style={{
            width: '8px', height: '8px', borderRadius: '50%',
            backgroundColor: state === 'CAPTURING' ? '#10b981' : state === 'PROCESSING' ? '#6366f1' : state === 'ERROR' ? '#ef4444' : '#f59e0b'
          }} />
          <span style={{ fontSize: '13px', fontWeight: 600, color: '#e2e8f0', letterSpacing: '0.02em' }}>
            Voice Meet AI
          </span>
        </div>
        
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <span style={{ fontSize: '10px', color: '#64748b', userSelect: 'none' }}>
            {isDragging ? 'Dragging...' : 'Drag to move'}
          </span>
          <button 
            onClick={() => chrome.runtime.sendMessage({ type: 'CLOSE_SESSION' })}
            style={{
              background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer',
              fontSize: '16px', lineHeight: 1, padding: '0 4px', display: 'flex', alignItems: 'center'
            }}
            title="Close AI"
          >
            ×
          </button>
        </div>
      </div>

      {/* Content Area */}
      <div style={{ padding: '16px' }}>
        
        {/* Transcript Area (Interviewer context) */}
        {transcript && (
          <div style={{ marginBottom: '16px' }}>
            <span style={{ fontSize: '10px', color: '#94a3b8', textTransform: 'uppercase', fontWeight: 600 }}>
              👤 Interviewer said:
            </span>
            <p style={{ 
              fontSize: '13px', margin: '6px 0 0', color: '#cbd5e1', 
              fontStyle: 'italic', borderLeft: '2px solid #475569', paddingLeft: '8px'
            }}>
              "{transcript}"
            </p>
          </div>
        )}

        {/* Suggestion Panel (LLM output) */}
        <SuggestionPanel suggestion={suggestion} isGenerating={isGenerating} />
        
        {/* Initializing State */}
        {state === 'INITIALIZING' && (
          <div style={{ textAlign: 'center', padding: '24px 0', color: '#f59e0b' }}>
            <span style={{ fontSize: '28px', display: 'block', marginBottom: '12px' }}>⏳</span>
            <p style={{ fontSize: '13px', fontWeight: 500 }}>Connecting to Voice Meet AI...</p>
            <p style={{ fontSize: '11px', color: '#64748b', marginTop: '6px' }}>Establishing audio & WebSocket</p>
          </div>
        )}

        {/* Listening state (Capturing but no data yet) */}
        {state === 'CAPTURING' && !transcript && !isGenerating && !suggestion && (
          <div style={{ textAlign: 'center', padding: '24px 0', color: '#cbd5e1' }}>
            <span style={{ fontSize: '28px', display: 'block', marginBottom: '12px' }}>🎧</span>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
              <span className="pulse-dot" style={{
                  width: '8px', height: '8px', backgroundColor: '#10b981', borderRadius: '50%',
                  boxShadow: '0 0 6px #10b981'
              }}></span>
              <p style={{ fontSize: '13px', fontWeight: 500 }}>Listening to conversation...</p>
            </div>
            <p style={{ fontSize: '11px', color: '#64748b', marginTop: '6px' }}>Waiting for speech to process</p>
          </div>
        )}
        {/* Processing state (Flushed, waiting for LLM) */}
        {state === 'PROCESSING' && !transcript && !suggestion && (
          <div style={{ textAlign: 'center', padding: '24px 0', color: '#818cf8' }}>
            <span style={{ fontSize: '28px', display: 'block', marginBottom: '12px' }}>⚙️</span>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
              <span className="pulse-dot" style={{
                  width: '8px', height: '8px', backgroundColor: '#6366f1', borderRadius: '50%',
                  boxShadow: '0 0 6px #6366f1'
              }}></span>
              <p style={{ fontSize: '13px', fontWeight: 500 }}>AI is processing the question...</p>
            </div>
          </div>
        )}
      </div>

      {/* Debug Alert Box */}
      {debugMsg && (
        <div style={{
          backgroundColor: '#7f1d1d', /* Tailwind red-900 */
          color: '#fca5a5', /* Tailwind red-300 */
          fontSize: '11px',
          padding: '8px 12px',
          borderTop: '1px solid #991b1b', /* red-800 */
          fontWeight: 500,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center'
        }}>
          <span>⚠️ {debugMsg}</span>
          <button 
            onClick={() => setDebugMsg('')}
            style={{ background: 'none', border: 'none', color: '#fca5a5', cursor: 'pointer', fontSize: '14px' }}
          >×</button>
        </div>
      )}

      {/* Control Bar */}
      <div style={{
        padding: '10px 16px',
        backgroundColor: '#0f172a',
        borderTop: '1px solid #334155',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center'
      }}>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button style={{
            background: '#334155', color: '#cbd5e1', border: 'none', borderRadius: '6px',
            padding: '6px 10px', fontSize: '11px', fontWeight: 600, cursor: 'pointer'
          }}>
            🎤 Mute Mic
          </button>
        </div>
        
        {state === 'CAPTURING' ? (
          <button 
            onClick={() => chrome.runtime.sendMessage({ type: 'STOP_CAPTURE' })}
            style={{
              background: '#dc2626', color: '#f8fafc', border: 'none', borderRadius: '6px',
              padding: '6px 12px', fontSize: '11px', fontWeight: 600, cursor: 'pointer',
              boxShadow: '0 2px 4px rgba(220, 38, 38, 0.2)'
            }}
          >
            ⏹ Stop Recording
          </button>
        ) : (
          <button 
            onClick={() => chrome.runtime.sendMessage({ type: 'CLOSE_SESSION' })}
            style={{
              background: '#10b981', color: '#f8fafc', border: 'none', borderRadius: '6px',
              padding: '6px 16px', fontSize: '11px', fontWeight: 600, cursor: 'pointer',
              boxShadow: '0 2px 4px rgba(16, 185, 129, 0.2)'
            }}
          >
            Done
          </button>
        )}
      </div>
    </div>
  );
}
