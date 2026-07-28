"""
main.py — FastAPI wrapper around the AI brain.

The Node server (server.js -> src/bot.js) calls POST /reply for every
patient message it can't answer with the deterministic booking/care
flows. This service is stateless: it receives the clinic facts and the
recent history in the request and returns { "text": "..." }.

Run it:
    cd berrybooked-server/ai_service
    pip install -r requirements.txt
    uvicorn main:app --reload --port 8000
"""
import os
from typing import Any, Dict, List, Optional

from fastapi import FastAPI
from pydantic import BaseModel, ConfigDict, Field

from bot import ai_reply

try:  # load ai_service/.env if python-dotenv is installed
    from dotenv import load_dotenv

    load_dotenv()
except ImportError:
    pass

app = FastAPI(title="BerryBooked AI Service")


class Message(BaseModel):
    # 'from' is a reserved word in Python, so accept it via alias.
    model_config = ConfigDict(populate_by_name=True)
    sender: str = Field(alias="from")
    text: Optional[str] = ""


class ReplyRequest(BaseModel):
    clinic: Dict[str, Any]
    history: List[Message] = []
    text: str


@app.get("/health")
def health() -> Dict[str, Any]:
    return {"ok": True, "llm": bool(os.environ.get("GEMINI_API_KEY"))}


@app.post("/reply")
async def reply(req: ReplyRequest) -> Dict[str, str]:
    history = [{"from": m.sender, "text": m.text} for m in req.history]
    text = await ai_reply(req.clinic, history, req.text)
    return {"text": text}
