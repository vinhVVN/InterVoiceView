import logging
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from .api import ws_session

# Setup simple logging
logging.basicConfig(level=logging.INFO)

app = FastAPI(title="Voice Meet AI", description="Backend for real-time speech processing")

# Enable CORS (crucial for local testing from Chrome extensions and different origins)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"], # For production, restrict to chrome-extension://<id>
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Mount our WebSockets router
app.include_router(ws_session.router)

@app.get("/health")
def health_check():
    """Simple endpoint to verify server is running (Useful for Render/Railway)."""
    return {"status": "ok", "service": "Voice Meet AI Backend"}
