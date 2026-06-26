import webrtcvad
import numpy as np
import io
import wave
from typing import List

class AudioProcessor:
    def __init__(self, sample_rate: int = 16000):
        self.sample_rate = sample_rate
        # Initialize VAD with mode 2 (aggressiveness from 0 to 3)
        self.vad = webrtcvad.Vad(2)
        
        # webrtcvad ONLY supports 10, 20, or 30 ms frames.
        # We choose 30ms for optimal balance.
        self.frame_duration_ms = 30
        self.frame_samples = int(self.sample_rate * self.frame_duration_ms / 1000) # 480 samples
        self.frame_bytes = self.frame_samples * 2 # 960 bytes (16-bit PCM = 2 bytes/sample)
        
        # Buffer to accumulate incoming 250ms chunks and slice them into 30ms frames
        self.internal_buffer = bytearray()
        
        # Buffer to store speech frames for the current utterance
        self.speech_buffer = bytearray()
        
        # Silence detection parameters
        self.silence_threshold_ms = 800
        self.silence_frames_max = int(self.silence_threshold_ms / self.frame_duration_ms) # ~26 frames
        self.consecutive_silence_frames = 0
        self.is_speaking = False

    def process_chunk(self, float32_bytes: bytes) -> List[bytes]:
        """
        Takes raw Float32 bytes (received from Frontend WebSocket),
        converts to Int16 PCM, slices into 30ms frames, and applies VAD.
        Returns a list of complete utterance WAV files (in bytes) if any end-of-speech is detected.
        """
        # 1. Convert Float32 (from browser AudioWorklet) to Int16 PCM
        float_array = np.frombuffer(float32_bytes, dtype=np.float32)
        # Clip to avoid overflow and convert to 16-bit integer
        int16_array = (float_array * 32767.0).clip(-32768, 32767).astype(np.int16)
        pcm_bytes = int16_array.tobytes()

        # 2. Append to internal buffer
        self.internal_buffer.extend(pcm_bytes)
        
        utterances = []
        
        # 3. Slice the internal buffer into exact 30ms (960 bytes) frames for webrtcvad
        while len(self.internal_buffer) >= self.frame_bytes:
            frame = self.internal_buffer[:self.frame_bytes]
            # Remove the processed frame from the buffer
            self.internal_buffer = self.internal_buffer[self.frame_bytes:]
            
            # Check if this frame contains speech
            is_speech = self.vad.is_speech(bytes(frame), self.sample_rate)
            
            if is_speech:
                self.consecutive_silence_frames = 0
                if not self.is_speaking:
                    self.is_speaking = True
                # Accumulate speech
                self.speech_buffer.extend(frame)
            else:
                if self.is_speaking:
                    # Keep accumulating silence within the speech buffer to avoid abrupt cut-offs
                    self.speech_buffer.extend(frame)
                    self.consecutive_silence_frames += 1
                    
                    # 4. End of Utterance detection
                    if self.consecutive_silence_frames >= self.silence_frames_max:
                        self.is_speaking = False
                        # Package the raw PCM buffer into a valid .wav file for the STT API
                        wav_data = self._create_wav_from_buffer(self.speech_buffer)
                        utterances.append(wav_data)
                        
                        # Reset for the next utterance
                        self.speech_buffer = bytearray()
                        self.consecutive_silence_frames = 0
                        
        return utterances

    def force_flush(self) -> bytes:
        """
        Forces the processor to flush the current speech buffer into a WAV file,
        regardless of whether a silence threshold was reached.
        """
        if len(self.speech_buffer) > 0:
            wav_data = self._create_wav_from_buffer(self.speech_buffer)
            self.speech_buffer = bytearray()
            self.consecutive_silence_frames = 0
            self.is_speaking = False
            return wav_data
        return b""

    def _create_wav_from_buffer(self, pcm_data: bytearray) -> bytes:
        """
        Wraps raw PCM Int16 bytes into a proper WAV format in-memory.
        Groq Whisper API requires standard media formats like .wav, .mp3, etc.
        """
        wav_io = io.BytesIO()
        with wave.open(wav_io, 'wb') as wav_file:
            wav_file.setnchannels(1) # Mono
            wav_file.setsampwidth(2) # 16-bit = 2 bytes
            wav_file.setframerate(self.sample_rate)
            wav_file.writeframes(pcm_data)
        
        return wav_io.getvalue()
