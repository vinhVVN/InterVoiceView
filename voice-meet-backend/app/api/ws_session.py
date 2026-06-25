from fastapi import APIRouter, WebSocket, WebSocketDisconnect
import logging
from ..core.audio_processor import AudioProcessor

router = APIRouter()
logger = logging.getLogger(__name__)

@router.websocket("/ws/session/{session_id}")
async def websocket_endpoint(websocket: WebSocket, session_id: str):
    await websocket.accept()
    # Acknowledge connection to client
    await websocket.send_json({"type": "ack", "data": f"Connected to session {session_id}"})
    
    # Initialize the audio processor for this specific session
    audio_processor = AudioProcessor(sample_rate=16000)
    
    try:
        while True:
            # The client sends binary frames (Float32 ArrayBuffer)
            float32_data = await websocket.receive_bytes()
            
            # Pass the 250ms float32 chunk through our processor.
            # This handles slicing into 30ms frames and VAD.
            completed_utterances_wavs = audio_processor.process_chunk(float32_data)
            
            # If the VAD detected >= 800ms of silence, it yields standard WAV files
            for wav_bytes in completed_utterances_wavs:
                logger.info(f"[{session_id}] End of Utterance! Created WAV file: {len(wav_bytes)} bytes")
                
                # TODO (Phase 3): Send `wav_bytes` to Groq Whisper STT API
                # For now, simulate transcription completed
                await websocket.send_json({
                    "type": "transcript",
                    "data": f"🎙️ [Simulated STT: Utterance captured ({len(wav_bytes)} bytes)] "
                })
                await websocket.send_json({"type": "done"})

    except WebSocketDisconnect:
        logger.info(f"[{session_id}] Client disconnected cleanly.")
    except Exception as e:
        logger.error(f"[{session_id}] WebSocket error: {e}")
        try:
            await websocket.send_json({"type": "error", "error": str(e)})
        except:
            pass
