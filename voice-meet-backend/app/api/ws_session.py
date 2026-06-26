import logging
from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from ..core.audio_processor import AudioProcessor
from ..core.stt_client import transcribe_audio
from ..core.llm_client import stream_interview_response

router = APIRouter()
logger = logging.getLogger(__name__)

@router.websocket("/ws/session/{session_id}")
async def websocket_endpoint(websocket: WebSocket, session_id: str):
    await websocket.accept()
    await websocket.send_json({"type": "ack", "data": f"Connected to session {session_id}"})
    
    # 1 AudioProcessor per WS session to isolate buffer states
    audio_processor = AudioProcessor(sample_rate=16000)
    
    # Simple sliding window for context (keep last 5 interactions)
    chat_history = []
    
    try:
        while True:
            # Receive generic message to handle both bytes (audio) and text (commands)
            message = await websocket.receive()
            
            completed_utterances_wavs = []
            
            if "bytes" in message:
                float32_data = message["bytes"]
                # Process audio chunk
                completed_utterances_wavs = audio_processor.process_chunk(float32_data)
                
            elif "text" in message:
                import json
                try:
                    command = json.loads(message["text"])
                    if command.get("type") == "flush_and_process":
                        logger.info(f"[{session_id}] Force flush requested!")
                        forced_wav = audio_processor.force_flush()
                        if forced_wav:
                            completed_utterances_wavs.append(forced_wav)
                        else:
                            await websocket.send_json({"type": "done"})
                except Exception as e:
                    logger.warning(f"[{session_id}] Invalid text message: {e}")
            
            for wav_bytes in completed_utterances_wavs:
                logger.info(f"[{session_id}] Utterance captured: {len(wav_bytes)} bytes.")
                
                # --- Phase 3 & 4 Pipeline ---
                
                # Step 1: Send 'transcribing' state back to extension UI
                await websocket.send_json({"type": "state", "data": "transcribing"})
                
                # Step 2: Speech to Text (Groq Whisper)
                transcript = await transcribe_audio(wav_bytes)
                if not transcript:
                    continue # Skip empty transcriptions (could be noise)
                
                logger.info(f"[{session_id}] Transcript: {transcript}")
                
                # Send the final transcript to the extension UI
                # (Notice in shared/types.ts the frontend expects text inside payload.text if following standard,
                # but wsClient expects it inside `data` based on: `if (message.data) callbacks.onTranscript(message.data);`)
                await websocket.send_json({
                    "type": "transcript",
                    "data": transcript
                })
                
                # Step 3: Stream LLM Suggestion (Groq Llama-3)
                await websocket.send_json({"type": "state", "data": "generating"})
                
                full_response = ""
                # Step 4: async for loop over the token generator
                async for token in stream_interview_response(transcript, chat_history):
                    # Immediately push token down WebSocket
                    await websocket.send_json({
                        "type": "token",
                        "data": token
                    })
                    full_response += token
                
                # Step 5: End of stream
                await websocket.send_json({"type": "done"})
                
                # Update context window
                chat_history.append({"role": "user", "content": transcript})
                chat_history.append({"role": "assistant", "content": full_response})
                
                # Keep history short to avoid exceeding context window and keep latency low
                if len(chat_history) > 10: # 5 turns (user + assistant)
                    chat_history = chat_history[-10:]

    except WebSocketDisconnect:
        logger.info(f"[{session_id}] Client disconnected cleanly.")
    except Exception as e:
        logger.error(f"[{session_id}] WebSocket error: {e}")
        try:
            await websocket.send_json({"type": "error", "error": str(e)})
        except:
            pass
