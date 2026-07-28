# BerryBooked AI Service (Python)

The AI receptionist's **language brain**, split out into a small Python
[FastAPI](https://fastapi.tiangolo.com/) service. It does one thing:
turn a patient message + clinic facts + recent chat history into a warm,
on-brand reply. LLM-first (Gemini) with a rule-based fallback.

Everything else — auth, the database, WhatsApp, and the deterministic
booking/slot engine — stays in the Node server (`../server.js`,
`../src/`). The Node bot (`../src/bot.js`) calls this service over HTTP
only when it needs a free-text reply.

```
Node server ──POST /reply──▶ Python AI service
(routes, DB,   { clinic,       (system prompt +
 booking)        history,        Gemini call +
                 text }          rule fallback)
            ◀── { text } ───────
```

## Files

| File | What it is |
|---|---|
| `bot.py` | The brain: `system_prompt`, `ai_reply` (Gemini), `fallback_reply` (rules). **Edit prompts and reply logic here.** |
| `main.py` | FastAPI app exposing `POST /reply` and `GET /health`. |
| `requirements.txt` | Python deps. |
| `.env.example` | Copy to `.env` and add your `GEMINI_API_KEY`. |

## Run it

```bash
cd berrybooked-server/ai_service
python -m venv .venv
# Windows:  .venv\Scripts\activate
# macOS/Linux:  source .venv/bin/activate
pip install -r requirements.txt

cp .env.example .env        # then paste your GEMINI_API_KEY
uvicorn main:app --reload --port 8000
```

Check it's up: <http://localhost:8000/health> →
`{"ok": true, "llm": true}` (`llm` is `false` if no key — fallback mode).

## Connect the Node server

In `berrybooked-server/.env`, point Node at this service:

```
AI_SERVICE_URL=http://localhost:8000
```

Start both processes (two terminals): `npm start` in `berrybooked-server`,
and `uvicorn main:app` here. If this service is down or slow, the Node bot
degrades to its own built-in rule-based reply, so chats never break.

## The `/reply` contract

Request:

```json
{
  "clinic": { "name": "...", "doctor": "...", "speciality": "...",
              "address": "...", "hours": "...", "pricing": { "Consultation": 500 } },
  "history": [ { "from": "patient", "text": "hi" },
               { "from": "ai", "text": "Hello! 👋" },
               { "from": "patient", "text": "how much is a session?" } ],
  "text": "how much is a session?"
}
```

Response:

```json
{ "text": "Here's our pricing: Consultation ₹500. Would you like to book a slot?" }
```
