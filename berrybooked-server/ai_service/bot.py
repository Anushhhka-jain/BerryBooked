"""
bot.py — the AI receptionist's language brain (Python port).

This owns exactly one job: turn a patient's message (plus the clinic
facts and recent chat history) into a warm, on-brand reply. It is
LLM-first (Gemini) with a rule-based fallback so the demo still works
with no API key.

It is deliberately stateless and knows nothing about the database,
booking, or WhatsApp — the Node server handles all of that and calls
`ai_reply()` over HTTP (see main.py). Booking stays deterministic in
Node; the LLM never invents appointment slots.
"""
import os
import re
import httpx

GEMINI_URL = (
    "https://generativelanguage.googleapis.com/v1beta/models/"
    "gemini-2.5-flash:generateContent"
)


def price_list(clinic: dict) -> str:
    """Render a clinic's pricing dict as 'Service ₹500 · Other ₹800'."""
    pricing = clinic.get("pricing") or {}
    return " · ".join(f"{name} ₹{price}" for name, price in pricing.items())


def system_prompt(clinic: dict) -> str:
    doctor = clinic.get("doctor") or "the doctor"
    return f"""You are the WhatsApp receptionist for {clinic.get('name')}, a {clinic.get('speciality') or 'healthcare'} clinic run by {doctor}.

FACTS you may share:
- Address: {clinic.get('address') or 'shared on request'}
- Hours: {clinic.get('hours') or 'Mon–Sat, 9:00 AM – 8:00 PM'}
- Pricing: {price_list(clinic) or 'shared on request'}

RULES:
- for every patient ask their name first.
- You handle LOGISTICS ONLY: pricing, timings, address, services, what to expect.
- NEVER give medical advice, diagnosis, or treatment opinions. If asked anything medical ("is this serious?", "what should I do for my pain?"), warmly say that's a great question for {doctor} and offer to book a consultation.
- If the patient wants to book, ask them for a preferred time — the booking system will take over.
- Match the patient's language (English/Hindi/Hinglish/Marathi).
- Keep replies short and warm, like a great front-desk person on WhatsApp. 1-3 sentences. Occasional emoji is fine but dont over do it, try talking to the person like a real human not AI
- Never invent available slots, discounts, or services not listed above."""


async def ai_reply(clinic: dict, history: list, text: str) -> str:
    """
    Generate a reply. `history` is a list of {"from": "patient"|"ai",
    "text": str} in chronological order, ending with the patient's
    latest message. Falls back to rules on any LLM error or missing key.
    """
    key = os.environ.get("GEMINI_API_KEY")
    if key:
        try:
            convo = [
                {
                    "role": "user" if m.get("from") == "patient" else "model",
                    "parts": [{"text": m.get("text") or ""}],
                }
                for m in history[-12:]
            ]
            # Gemini requires the conversation to start with a user turn.
            while convo and convo[0]["role"] != "user":
                convo.pop(0)

            async with httpx.AsyncClient(timeout=20) as client:
                res = await client.post(
                    GEMINI_URL,
                    headers={"content-type": "application/json", "x-goog-api-key": key},
                    json={
                        "systemInstruction": {"parts": [{"text": system_prompt(clinic)}]},
                        "contents": convo,
                        "generationConfig": {
                            "maxOutputTokens": 300,
                            "thinkingConfig": {"thinkingBudget": 0},
                        },
                    },
                )
            data = res.json()
            if data.get("error"):
                raise RuntimeError(data["error"].get("message"))
            parts = (data.get("candidates") or [{}])[0].get("content", {}).get("parts", [])
            out = "\n".join(p.get("text", "") for p in parts).strip()
            if out:
                return out
        except Exception as e:  # noqa: BLE001 — any failure should degrade gracefully
            print("LLM error, using fallback:", e)
    return fallback_reply(text, clinic)


def fallback_reply(text: str, clinic: dict) -> str:
    """Rule-based replies so the bot works with no API key or a down LLM."""
    t = (text or "").lower()
    name = clinic.get("name")
    doctor = clinic.get("doctor") or "the doctor"

    if re.search(r"(price|cost|charge|fee|kitna|much)", t):
        return f"Here's our pricing: {price_list(clinic) or 'the doctor will share pricing at your visit'}. Would you like to book a slot?"
    if re.search(r"(time|hour|open|close|timing|kab)", t):
        return f"We're open {clinic.get('hours') or 'Mon–Sat, 9 AM – 8 PM'}. Want me to check available slots for you?"
    if re.search(r"(where|address|location|kaha|reach)", t):
        return f"We're at {clinic.get('address') or 'the clinic — I will share directions'} 📍 Want to book a visit?"
    if re.search(r"(home visit|home)", t):
        return "Yes, we do home visits (post-surgery rehab and mobility cases). Which area are you in?"
    if re.search(r"(pain|hurt|injury|serious|treat|cure|dard)", t):
        return f"That's exactly the kind of thing {doctor} can assess properly in a consultation. Shall I check today's available slots for you?"
    if re.search(r"(hi|hello|hey|namaste)", t):
        return f"Hello! 👋 Welcome to {name}. I can help with appointments, pricing, and timings. What can I do for you?"
    if re.search(r"(thank|thanks|shukriya)", t):
        return "You're welcome! Take care 😊"
    return f"I can help with appointments, pricing, timings, and directions for {name}. What would you like to know?"
