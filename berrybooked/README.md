# BerryBooked — AI Receptionist for Clinics (MVP Dashboard)

The clinic owner's dashboard for an AI WhatsApp receptionist. Patients discover the clinic on Google Maps / website / Instagram, chat on WhatsApp, and the AI answers questions, quotes prices, books appointments, sends reminders, and captures every lead — this dashboard is where the clinic owner sees it all.

## Run it

No build step. Just open `index.html` in a browser, or serve it:

```bash
cd berrybooked
python3 -m http.server 8000
# open http://localhost:8000
```

## Pages

| Page | What it shows |
|---|---|
| `index.html` | Dashboard — care team, new leads, schedule, today's appointments, recent AI conversations, performance rings |
| `appointments.html` | Full schedule with day filters, booking stats, no-shows prevented |
| `conversations.html` | WhatsApp-style viewer of every chat the AI handled |
| `leads.html` | All captured leads with stage filters + Google Sheets sync status |
| `settings.html` | Clinic profile, brain packs (Physio / Dental / Derma), AI behaviour toggles, integrations |

## Structure

```
berrybooked/
├── index.html
├── appointments.html
├── conversations.html
├── leads.html
├── settings.html
├── css/styles.css      # all styling + design tokens
├── js/data.js          # mock data (swap for API calls)
└── js/app.js           # rings, toasts, shared helpers
```

## Making it real (v1 backend roadmap)

1. **WhatsApp**: Meta WhatsApp Business Cloud API (or a BSP like Gupshup/Twilio to start faster). Webhook receives messages.
2. **AI layer**: LLM call with a system prompt built from the clinic's Settings (profile, pricing, hours, brain pack). Hard rule: logistics only, medical questions → route to doctor.
3. **Booking engine**: check Google Calendar free/busy → offer slots → create event on confirmation.
4. **Storage**: append every lead/booking to the clinic's Google Sheet (Sheets API) + your own Postgres for the dashboard.
5. **Reminders**: cron job → WhatsApp template messages (2h before + morning-of).
6. **This dashboard**: replace `js/data.js` mock objects with `fetch()` calls to your API — the component rendering already consumes the same shapes.

## Design tokens

Mauve canvas `#c3abc2` → cream shell `#f4eee4` → plum `#4e3c4e` accents, with pastel data colors (pink `#e25c70`, teal `#66c2b5`, yellow `#eec05e`). Fonts: Quicksand (display) + Nunito Sans (body).
