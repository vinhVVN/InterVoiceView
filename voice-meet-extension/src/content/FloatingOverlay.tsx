import React, { useState, useEffect, useRef } from 'react';
import { BackgroundToContentMessage, ExtensionState } from '../shared/types';
import SuggestionPanel from './SuggestionPanel';

export default function FloatingOverlay() {
  // Draggable state
  const [position, setPosition] = useState({ x: 24, y: 24 });
  const [isDragging, setIsDragging] = useState(false);
  const dragOffset = useRef({ x: 0, y: 0 });

  // Data state
  const [state, setState] = useState<ExtensionState>('IDLE');
  const [transcript, setTranscript] = useState('');
  const [suggestion, setSuggestion] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);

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
        case 'ERROR':
          console.error('[VoiceMeet] UI Error:', message.payload?.error);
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

  // Don't render the UI if the extension isn't capturing
  if (state === 'IDLE') return null;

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
            backgroundColor: state === 'CAPTURING' ? '#10b981' : state === 'ERROR' ? '#ef4444' : '#f59e0b'
          }} />
          <span style={{ fontSize: '13px', fontWeight: 600, color: '#e2e8f0', letterSpacing: '0.02em' }}>
            Voice Meet AI
          </span>
        </div>
        <span style={{ fontSize: '10px', color: '#64748b', userSelect: 'none' }}>
          {isDragging ? 'Dragging...' : 'Drag to move'}
        </span>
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
        
        {/* Welcome state */}
        {!transcript && !isGenerating && !suggestion && (
          <div style={{ textAlign: 'center', padding: '20px 0', color: '#64748b' }}>
            <span style={{ fontSize: '24px', display: 'block', marginBottom: '8px' }}>🎧</span>
            <p style={{ fontSize: '13px' }}>Listening to the conversation...</p>
          </div>
        )}
      </div>
    </div>
  );
}
