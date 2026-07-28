# 🍓 BerryBooked — Working Model (Backend + Bot)

The actual AI receptionist engine. One brain, two doors:

- **Simulator** (works right now, no approvals needed) — a WhatsApp-style test chat
- **Real WhatsApp** (plug in when Meta approves your number) — same brain, zero code changes

Booking is deterministic code (the AI never invents slots). The LLM handles conversation; a rule-based fallback runs if you haven't added an API key yet — so the demo works out of the box.

## Run it (Windows)

```bash
# 1. Install Node.js from https://nodejs.org (LTS) if you don't have it
# 2. In VS Code terminal (Ctrl+`):
cd berrybooked-server
npm install
copy .env.example .env
npm start
```

Open **http://localhost:3000/simulator.html** — chat with your bot. Try the full flow:

1. "How much do you charge?" → pricing
2. "Any slots today?" → real availability from the booking engine
3. "5 pm" → slot check
4. "Aarav Mehta" → **booked**, lead saved, appointment created
5. "My back hurts, is it serious?" → routed to doctor (never gives medical advice)

Every chat is persisted to `data/db.json` — leads, appointments, full conversation history.

## Turn on the real LLM (recommended)

1. Get a key at https://aistudio.google.com/apikey
2. Put it in `.env`: `GEMINI_API_KEY=AIza...`
3. Restart. Now the bot handles anything conversational — Hinglish, weird questions, small talk — while booking stays deterministic.

## API endpoints (wire your dashboard to these)

| Endpoint | Returns |
|---|---|
| `POST /api/simulate` `{phone, text}` | bot reply |
| `GET /api/leads` | all captured leads |
| `GET /api/appointments` | all bookings |
| `GET /api/conversations` | full chat history per patient |
| `GET /api/slots?day=0` | open slots (0=today, 1=tomorrow) |
| `GET /api/clinic` | clinic profile |

To connect your BerryBooked dashboard: replace the mock arrays in `js/data.js` with `fetch("http://localhost:3000/api/leads")` etc. The shapes match.

## Go live on real WhatsApp (when ready)

1. Create a Meta developer app → add WhatsApp product → https://developers.facebook.com
2. Get the **temporary token + phone number ID** from API Setup (works instantly with 5 test numbers — enough for pilots!)
3. Put both in `.env`
4. Expose your server: `npx ngrok http 3000` → copy the https URL
5. In Meta dashboard, set webhook to `https://YOUR-NGROK-URL/webhook`, verify token `berrybooked-verify`, subscribe to `messages`
6. Message the test number from your phone — your bot replies on real WhatsApp 🎉

For production (any customer's number): complete Meta Business verification, or launch faster via a BSP like Gupshup/AiSensy and point their webhook at the same `/webhook`.

## File map

```
berrybooked-server/
├── server.js            # Express app + API routes
├── src/
│   ├── bot.js           # the brain: LLM + fallback + booking state machine
│   ├── booking.js       # slot engine (swap in Google Calendar later)
│   ├── whatsapp.js      # Meta Cloud API webhook + sender
│   └── store.js         # JSON persistence (swap in Postgres later)
├── public/simulator.html # WhatsApp-style test chat
├── .env.example
└── data/db.json         # created on first run
```

## What to build next (v2)

- Reminder cron (2h before appointment → WhatsApp template message)
- Google Sheets append on every new lead
- Google Calendar free/busy instead of local slots
- Multi-clinic support (clinic ID per WhatsApp number) — this is when it becomes a SaaS
