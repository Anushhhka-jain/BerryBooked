# Deploying BerryBooked

## Why not Netlify?

Netlify hosts static sites and short-lived serverless functions. BerryBooked is a
**long-running server**: it holds the WhatsApp webhook open and runs the
appointment-reminder scheduler every minute. It needs a host that keeps a Node
process alive. **Render** (render.com) gives the same connect-GitHub-and-click
experience, has a free tier, and this repo is already configured for it.

## Deploy on Render (10 minutes)

1. Push this folder to a GitHub repo:
   ```
   cd berrybooked-server
   git init
   git add .
   git commit -m "BerryBooked v1"
   ```
   Create a repo on github.com and push. `.gitignore` already keeps `.env`,
   `node_modules/` and local data out of git — never commit secrets.

2. On https://render.com → **New → Blueprint** → connect the repo.
   Render reads `render.yaml` automatically.

3. When prompted, fill the environment variables (same values as your local
   `.env`):
   - `GEMINI_API_KEY`
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
   - `SUPABASE_SECRET_KEY`
   - `FOUNDER_EMAILS`

4. Deploy. Your product is live at `https://berrybooked.onrender.com`
   (or similar). The `/health` endpoint keeps Render's checks green.

> Free-tier note: Render spins the free instance down after ~15 min of no
> traffic; the first request after that takes ~30s. Fine for the first users;
> upgrade to the $7 starter plan when a real clinic depends on reminders
> firing exactly on time.

## Connect WhatsApp (after deploy)

1. https://developers.facebook.com → create an app → add **WhatsApp**.
2. Meta → WhatsApp → Configuration → Webhook:
   - Callback URL: `https://<your-app>.onrender.com/webhook`
   - Verify token: `berrybooked-verify`
   - Subscribe to the `messages` field.
3. For each doctor: register their number in Meta (WhatsApp → API Setup),
   copy the **Phone number ID** and a **permanent access token**, then paste
   both in your **Founder console → Connect** for that doctor's clinic.
4. The doctor's Settings tab flips to "Connected" and the AI answers their
   patients on WhatsApp — replies, bookings, reminders, payment asks, all of it.

## Before your first real user — checklist

- [ ] Run all SQL files in Supabase (schema, migrations 2–4, fixes) — SQL Editor
- [ ] Rotate the Supabase **secret key** (Settings → API keys) since it was
      shared in a chat during development, and update it in Render's env vars
- [ ] Turn OFF "Confirm email" in Supabase (Auth → Sign In / Providers → Email)
      or configure a custom SMTP so signup confirmations actually deliver
- [ ] Sign up as a test doctor on the live URL, book via the founder console's
      "Test bot", check the reminder fires (book a slot ~1h away)
- [ ] Set `FOUNDER_EMAILS` to only YOUR emails
