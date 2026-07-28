# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

BerryBooked is an AI WhatsApp receptionist for clinics (India market). Patients chat on WhatsApp, the AI answers questions, quotes prices, books appointments, sends reminders, and captures leads. Doctors see everything on a dashboard, and can run patient campaigns, send prescriptions, and collect Google reviews from it.

Two sub-projects live in this repo:

- **`berrybooked/`** — Static HTML/CSS/JS dashboard (clinic owner UI). No build step; originally used mock data, now mostly superseded by the server's `public/` pages.
- **`berrybooked-server/`** — The working backend (Node/Express, ES modules). This is where active development happens.

## Commands

```bash
# Install & run the server
cd berrybooked-server
npm install
npm start              # production
npm run dev            # watch mode (node --watch)

# The static dashboard (legacy)
cd berrybooked
python3 -m http.server 8000
```

No test suite, no linter, no build step. Node >= 20 required.

## Environment variables

Set in `berrybooked-server/.env` (copy `.env.example`):

| Variable | Purpose |
|---|---|
| `GEMINI_API_KEY` | Enables LLM mode (Gemini). Without it, bot uses rule-based fallback. |
| `SUPABASE_URL` + `SUPABASE_ANON_KEY` + `SUPABASE_SECRET_KEY` | Multi-tenant Supabase backend. Without these, falls back to local `data/db.json`. |
| `WHATSAPP_TOKEN` + `WHATSAPP_PHONE_NUMBER_ID` | Real WhatsApp Cloud API. Without these, only the simulator works. |
| `FOUNDER_EMAILS` | Comma-separated emails that get founder console access. |

## Architecture (server)

```
server.js          → Express routes, auth (Supabase JWT or local), reminder scheduler
src/bot.js         → Conversation orchestration: care flows + booking state machine; delegates free-text replies to the Python AI service
src/booking.js     → Deterministic slot engine (the LLM never invents slots)
src/store.js       → Data layer: Supabase (multi-tenant) or JSON file (single-tenant demo)
src/whatsapp.js    → Meta Cloud API webhook receiver + message sender
ai_service/        → Python (FastAPI) AI reply brain: system prompt + Gemini call + rule fallback (see ai_service/README.md)
public/            → Dashboard, simulator, login/signup (served by Express)
supabase/          → SQL schema + migrations (run in order: schema → migration-2 → 3 → 4 → 5)
```

Run both processes: `npm start` (Node) in `berrybooked-server/` and `uvicorn main:app --port 8000` in `berrybooked-server/ai_service/`.

Key design decisions:
- **Two-backend store**: `store.js` exports the same API whether backed by Supabase or `db.json`. Every function takes `clinicId` first; the JSON backend ignores it.
- **Bot replies are `{ text, buttons? }`**: Buttons render as quick-reply chips in the simulator and native interactive buttons on WhatsApp. A button "click" sends its title as text — no extra parsing needed.
- **Booking is deterministic code, never LLM**: The LLM handles conversation; `booking.js` handles slot availability and creation. Hard rule: logistics only, medical questions get routed to the doctor.
- **AI replies live in Python**: `src/bot.js` runs the deterministic care/booking flows, then POSTs anything left to the stateless Python service at `AI_SERVICE_URL` (`/reply` with `{ clinic, history, text }` → `{ text }`). The `GEMINI_API_KEY` now belongs to `ai_service/`. If the service is unreachable, `bot.js` falls back to its own local rule-based `fallbackReply` so chats never break.
- **Handoff model**: Doctor can take over a chat from the dashboard; bot goes silent for that patient until handoff is released.
- **Reminder scheduler**: `setInterval` in `server.js` checks every 60s for appointments needing 24h or 1h reminders. Requires migration-4 columns.
- **Auth**: Supabase mode uses JWT Bearer tokens; local mode uses simple email/password check. The `scoped()` wrapper resolves clinic from token. `founderOnly()` gates the founder console.
- **Engagement features (migration-5)**: Four competitor-parity features, all in `server.js` + the dashboard's Campaigns tab / patient detail:
  - *Broadcasts & recall* — `POST /api/broadcast` sends one message to a patient segment; `recipientsForSegment()` defines segments including the recall ones (`inactive-90d`, `unfinished-plan`). History in the `broadcasts` table.
  - *Reviews* — marking a visit `completed` (appointments PATCH) auto-sends the clinic's `google_review_url` once, guarded by `appointments.review_sent`.
  - *Pre-visit intake* — after a successful booking, `bot.js` asks the visit reason and stores it to `patients.intake` (shown on the patient profile).
  - *Digital prescriptions (EMR-lite)* — `POST /api/prescriptions` saves an Rx to the `prescriptions` table and delivers a formatted copy on WhatsApp.
  - **Backend-parity gotcha**: the JSON backend mutates the object returned by `listAppointments()` in place, so `updateAppointment()` also mutates the caller's `current`. Snapshot any pre-update fields (e.g. `prevStatus`) *before* calling it — the review + no-show-recovery triggers depend on this.

## Deployment

Configured for Render (render.com) via `render.yaml`. See `DEPLOY.md` for full instructions. Health check at `/health`.

## Database migrations

Run SQL files in Supabase SQL Editor in order:
1. `supabase/schema.sql`
2. `supabase/migration-2-doctors-patients.sql`
3. `supabase/migration-3-plans-whatsapp.sql`
4. `supabase/migration-4-reminders-payments.sql`
5. `supabase/migration-5-engagement.sql` (broadcasts, prescriptions, reviews, intake)
