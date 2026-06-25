import os
import logging
from typing import AsyncGenerator, List, Dict
from groq import AsyncGroq
from dotenv import load_dotenv

load_dotenv()
logger = logging.getLogger(__name__)

client = AsyncGroq(api_key=os.environ.get("GROQ_API_KEY"))

# Setup the persona for the AI assistant
SYSTEM_PROMPT = """Bạn là một trợ lý AI thông minh chuyên hỗ trợ ứng viên trong các buổi phỏng vấn hoặc cuộc họp. 
Người dùng đang tham gia một cuộc phỏng vấn. Bạn sẽ nhận được bản ghi âm (transcript) lời nói của người phỏng vấn.
Nhiệm vụ của bạn:
- Phân tích câu hỏi hoặc ý kiến của người phỏng vấn.
- Đưa ra một câu trả lời ngắn gọn, xuất sắc, đi thẳng vào vấn đề.
- Sử dụng các gạch đầu dòng (bullet points) để ứng viên có thể đọc lướt cực kỳ nhanh.
- KHÔNG dài dòng, KHÔNG chào hỏi. Đi thẳng vào trọng tâm. Tối đa 3 câu."""

async def stream_interview_response(transcript: str, chat_history: List[Dict[str, str]]) -> AsyncGenerator[str, None]:
    """
    Takes the transcript and chat history, then streams the LLM's response chunk by chunk.
    This allows the frontend to show a 'typewriter' effect in real-time.
    """
    messages = [{"role": "system", "content": SYSTEM_PROMPT}]
    messages.extend(chat_history)
    messages.append({"role": "user", "content": transcript})
    
    try:
        # stream=True is critical for the < 3 second E2E latency constraint.
        stream = await client.chat.completions.create(
            model="llama-3.3-70b-versatile",
            messages=messages,
            temperature=0.5,
            max_tokens=300,
            stream=True
        )
        
        async for chunk in stream:
            # Yield each token as soon as Groq's LPU computes it
            token = chunk.choices[0].delta.content
            if token is not None:
                yield token
                
    except Exception as e:
        logger.error(f"[LLM] Groq streaming failed: {e}")
        yield f" [Error generating response: {e}]"
