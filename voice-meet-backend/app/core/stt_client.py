import os
import logging
from groq import AsyncGroq
from dotenv import load_dotenv

load_dotenv()
logger = logging.getLogger(__name__)

# Instantiate client once to reuse connections
api_key = os.environ.get("GROQ_API_KEY")
if not api_key:
    logger.warning("GROQ_API_KEY is not set in environment variables!")
    
client = AsyncGroq(api_key=api_key)

async def transcribe_audio(wav_buffer: bytes) -> str:
    """
    Transcribes a raw WAV buffer using Groq's fast Whisper API.
    Returns the recognized text or an empty string if it fails.
    """
    try:
        # The file parameter expects a tuple: (filename, file_content, content_type)
        # We wrap our in-memory bytes properly for the multipart/form-data payload.
        response = await client.audio.transcriptions.create(
            file=("audio.wav", wav_buffer, "audio/wav"),
            model="whisper-large-v3-turbo",  # Whisper v3 Turbo is incredibly fast on Groq
            prompt="", # Optional: can pass previous transcript here to give context for better spelling
            response_format="json",
            language="vi" # Set to 'vi' for Vietnamese, or 'en' for English
        )
        return response.text.strip()
    except Exception as e:
        logger.error(f"[STT] Groq Transcription failed: {e}")
        return ""
