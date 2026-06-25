import React, { useEffect, useRef } from 'react';

interface Props {
  suggestion: string;
  isGenerating: boolean;
}

export default function SuggestionPanel({ suggestion, isGenerating }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);

  // Auto-scroll to the bottom when new text streams in (typewriter effect)
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [suggestion]);

  // Don't render anything if we have no suggestion and aren't generating
  if (!suggestion && !isGenerating) return null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
        <span style={{ fontSize: '11px', color: '#818cf8', textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: 700 }}>
          💡 AI Suggestion
        </span>
        {isGenerating && (
          <span style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '10px', color: '#10b981', fontWeight: 600 }}>
            <span className="pulse-dot" style={{
                width: '6px', height: '6px', backgroundColor: '#10b981', borderRadius: '50%',
                boxShadow: '0 0 4px #10b981'
            }}></span>
            Streaming (~250ms)
          </span>
        )}
      </div>
      
      <div 
        ref={scrollRef}
        style={{
          maxHeight: '180px',
          overflowY: 'auto',
          backgroundColor: '#0f172a', /* slate-900 */
          padding: '12px',
          borderRadius: '8px',
          fontSize: '14px',
          lineHeight: '1.6',
          color: '#f8fafc', /* slate-50 */
          whiteSpace: 'pre-wrap',
          border: '1px solid #1e293b', /* slate-800 */
          boxShadow: 'inset 0 2px 4px 0 rgb(0 0 0 / 0.05)'
        }}
      >
        {suggestion || <span style={{ color: '#64748b', fontStyle: 'italic' }}>Thinking...</span>}
      </div>
    </div>
  );
}
