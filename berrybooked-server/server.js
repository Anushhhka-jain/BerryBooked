// ============================================================
// server.js — BerryBooked backend
// One brain, two doors:
//   /api/simulate  → test chat (works today, no WhatsApp needed)
//   /webhook       → real WhatsApp Cloud API (plug in later)
// Plus /api/* endpoints the dashboard fetches — every one of
// them scoped to the signed-in user's clinic.
// ============================================================
import "dotenv/config";
import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import { handleMessage, recoveryOffer } from "./src/bot.js";
import { mountWhatsApp, sendWhatsApp } from "./src/whatsapp.js";
import {
  usingSupabase, supaAdmin, LOCAL_CLINIC_ID,
  getClinicInfo, defaultClinicId, ensureUserClinic,
  listLeads, listAppointments, listConversations,
  addAppointment, updateAppointment,
  patientProfiles, setPatientExtras, upsertLead,
  getWhatsAppSettings, setWhatsAppSettings,
  founderStats, userFromToken,
  addMessage, getMessages, setHandoff, setClinicSettings, updateClinicInfo,
  upcomingConfirmed, markReminderSent, markReviewSent, whatsappCreds,
  logBroadcast, listBroadcasts, addPrescription, listPrescriptions,
} from "./src/store.js";
import { availableSlots, schedulePlan } from "./src/booking.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));
app.get("/", (req, res) => res.redirect("/login.html"));

// ------------------------------------------------------------
// Auth: resolve the caller's clinic
//  - Supabase mode: Bearer token → user → their clinic
//    (auto-created on first visit if they don't have one)
//  - JSON mode: single shared local clinic, no token needed
// ------------------------------------------------------------
const clinicCache = new Map(); // token -> { clinicId, exp }

async function clinicFromReq(req) {
  if (!usingSupabase) return LOCAL_CLINIC_ID;
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const hit = clinicCache.get(token);
  if (hit && hit.exp > Date.now()) return hit.clinicId;
  const { data, error } = await supaAdmin.auth.getUser(token);
  if (error || !data?.user) return null;
  const clinicId = await ensureUserClinic(data.user);
  clinicCache.set(token, { clinicId, exp: Date.now() + 60_000 });
  return clinicId;
}

// Wrap a handler with clinic resolution; 401 when not signed in.
const scoped = (fn) => async (req, res) => {
  try {
    const clinicId = await clinicFromReq(req);
    if (!clinicId) return res.status(401).json({ error: "sign in to access this" });
    await fn(clinicId, req, res);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
};

// ---------- Public config for the login/signup pages ----------
app.get("/api/config", (req, res) => {
  res.json({
    supabaseUrl: process.env.SUPABASE_URL || "",
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY || "",
  });
});

// Local fallback login, used only when Supabase isn't connected.
app.post("/api/login", (req, res) => {
  if (usingSupabase) return res.status(400).json({ error: "Use Supabase sign-in" });
  const { email, password } = req.body || {};
  const okEmail = process.env.ADMIN_EMAIL || "berrybooked@gmail.com";
  const okPass = process.env.ADMIN_PASSWORD || "bb1234";
  if (email?.toLowerCase() === okEmail.toLowerCase() && password === okPass) {
    return res.json({ ok: true });
  }
  res.status(401).json({ error: "Wrong email or password" });
});

// ---------- Simulator: chat with the bot without WhatsApp ----------
// The patient side is public; the clinic comes from the link
// (?clinic=<id>, added by the dashboard) or falls back to the
// first clinic for quick demos.
app.post("/api/simulate", async (req, res) => {
  try {
    const { phone = "demo-patient", text, clinic } = req.body || {};
    if (!text) return res.status(400).json({ error: "text is required" });
    const clinicId = clinic || await defaultClinicId();
    if (!clinicId) return res.status(400).json({ error: "no clinic exists yet — sign up first" });
    const reply = await handleMessage(clinicId, phone, text);
    res.json({ reply: reply.text, buttons: reply.buttons || [] });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
});

// Minimal public clinic info for the simulator header (name only).
app.get("/api/clinic-info", async (req, res) => {
  const clinicId = req.query.clinic || await defaultClinicId();
  const c = clinicId ? await getClinicInfo(clinicId) : null;
  if (!c) return res.status(404).json({ error: "clinic not found" });
  res.json({ id: c.id, name: c.name, doctor: c.doctor });
});

// ---------- Dashboard data APIs (clinic-scoped) ----------
app.get("/api/clinic", scoped(async (clinicId, req, res) => {
  res.json(await getClinicInfo(clinicId));
}));

// Doctor edits their profile (name, clinic, specialty, address, hours).
app.patch("/api/clinic", scoped(async (clinicId, req, res) => {
  const { name, doctor, speciality, address, hours } = req.body || {};
  if (name !== undefined && !String(name).trim()) {
    return res.status(400).json({ error: "clinic name can't be empty" });
  }
  await updateClinicInfo(clinicId, { name, doctor, speciality, address, hours });
  res.json({ ok: true });
}));

app.get("/api/leads", scoped(async (clinicId, req, res) => {
  res.json(await listLeads(clinicId));
}));

app.get("/api/appointments", scoped(async (clinicId, req, res) => {
  res.json(await listAppointments(clinicId));
}));

app.get("/api/conversations", scoped(async (clinicId, req, res) => {
  res.json(await listConversations(clinicId));
}));

app.get("/api/slots", scoped(async (clinicId, req, res) => {
  res.json(await availableSlots(clinicId, Number(req.query.day || 0)));
}));

// ---------- Appointment management (dashboard edits) ----------
async function slotTaken(clinicId, date, time, exceptId) {
  const appts = await listAppointments(clinicId);
  return appts.some(a =>
    a.id !== exceptId && a.date === date &&
    a.time.toLowerCase() === String(time).toLowerCase() &&
    a.status !== "cancelled");
}

app.post("/api/appointments", scoped(async (clinicId, req, res) => {
  const { phone, name, service, date, time } = req.body || {};
  if (!phone || !date || !time) return res.status(400).json({ error: "phone, date and time are required" });
  if (await slotTaken(clinicId, date, time)) return res.status(409).json({ error: `${time} on ${date} is already booked` });
  const appt = await addAppointment(clinicId, { phone, name, service, date, time });
  if (!appt) return res.status(409).json({ error: `${time} on ${date} is already booked` });
  await upsertLead(clinicId, phone, { name: name || undefined, service: service || undefined, stage: "Booked" });
  res.json(appt);
}));

app.patch("/api/appointments/:id", scoped(async (clinicId, req, res) => {
  const { name, service, date, time, status, phone, payment_status } = req.body || {};
  const current = (await listAppointments(clinicId)).find(a => String(a.id) === req.params.id);
  if (!current) return res.status(404).json({ error: "appointment not found" });
  // Snapshot the pre-update state: the JSON backend mutates `current` in
  // place inside updateAppointment(), so read these before the write.
  const prevStatus = current.status;
  const prevReviewSent = current.review_sent;
  const newDate = date ?? current.date;
  const newTime = time ?? current.time;
  const newStatus = status ?? current.status;
  if (newStatus !== "cancelled" && await slotTaken(clinicId, newDate, newTime, current.id)) {
    return res.status(409).json({ error: `${newTime} on ${newDate} is already booked` });
  }
  const appt = await updateAppointment(clinicId, current.id, {
    ...(name !== undefined && { name }),
    ...(service !== undefined && { service }),
    ...(phone !== undefined && { phone }),
    ...(payment_status !== undefined && { payment_status }),
    date: newDate, time: newTime, status: newStatus,
  });

  // No-show recovery: doctor cancels / marks no-show → bot immediately
  // offers the patient new slots so the visit isn't lost.
  if (prevStatus === "confirmed" && (newStatus === "cancelled" || newStatus === "no-show")) {
    try {
      const rec = await recoveryOffer(clinicId, current.phone, current.service);
      if (rec.text) {
        const note = (newStatus === "no-show"
          ? `We missed you at your ${current.time} appointment today! No worries — `
          : `Your appointment on ${current.date} at ${current.time} was cancelled. `) + rec.text;
        await addMessage(clinicId, current.phone, "ai", note);
        await sendWhatsApp(current.phone, note, await whatsappCreds(clinicId), rec.buttons);
      }
    } catch (e) { console.error("recovery message failed:", e.message); }
  }

  // Reviews & reputation: doctor marks a visit completed → ask the patient
  // for a Google review (once), if the clinic has set a review link.
  if (newStatus === "completed" && prevStatus !== "completed") {
    try {
      const clinic = await getClinicInfo(clinicId);
      if (clinic?.google_review_url && !prevReviewSent) {
        const marked = await markReviewSent(clinicId, current.id);
        if (marked) {
          const text = `Thank you for visiting ${clinic.name}! 🌟 We'd love your feedback — it really helps other patients find us. Could you leave a quick review here?\n${clinic.google_review_url}`;
          await addMessage(clinicId, current.phone, "ai", text);
          await sendWhatsApp(current.phone, text, await whatsappCreds(clinicId));
        }
      }
    } catch (e) { console.error("review request failed:", e.message); }
  }
  res.json(appt);
}));

// ---------- Clinic settings (doctor-editable: UPI, Google review link) ----------
app.patch("/api/settings/clinic", scoped(async (clinicId, req, res) => {
  const patch = {};
  if (req.body?.upi_id !== undefined) patch.upi_id = req.body.upi_id;
  if (req.body?.google_review_url !== undefined) patch.google_review_url = req.body.google_review_url;
  await setClinicSettings(clinicId, patch);
  res.json({ ok: true });
}));

// ---------- Live chat: doctor replies + bot handoff ----------
// The doctor answers from the dashboard; replying pauses the bot for
// that patient until the doctor hands the chat back.
app.post("/api/conversations/:phone/reply", scoped(async (clinicId, req, res) => {
  const { text } = req.body || {};
  if (!text?.trim()) return res.status(400).json({ error: "text is required" });
  const phone = req.params.phone;
  try { await setHandoff(clinicId, phone, true); } catch (e) { console.error(e.message); }
  await addMessage(clinicId, phone, "staff", text.trim());
  await sendWhatsApp(phone, text.trim(), await whatsappCreds(clinicId));
  res.json({ ok: true });
}));

app.patch("/api/conversations/:phone/handoff", scoped(async (clinicId, req, res) => {
  await setHandoff(clinicId, req.params.phone, Boolean(req.body?.on));
  res.json({ ok: true });
}));

// Patient-side polling for the simulator: new bot/staff messages since a
// timestamp (real WhatsApp gets these pushed; the simulator polls).
app.get("/api/sim-poll", async (req, res) => {
  try {
    const { clinic, phone, since } = req.query;
    if (!clinic || !phone) return res.status(400).json({ error: "clinic and phone required" });
    const messages = (await getMessages(clinic, phone))
      .filter(m => m.from !== "patient" && (!since || m.at > since));
    res.json({ messages });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ---------- Reports: 14-day trends for the dashboard ----------
app.get("/api/reports", scoped(async (clinicId, req, res) => {
  const [leads, appts] = await Promise.all([listLeads(clinicId), listAppointments(clinicId)]);
  const dayKey = (d) => d.toISOString().slice(0, 10);
  const today = new Date();
  const days = Array.from({ length: 14 }, (_, i) => {
    const d = new Date(today); d.setDate(today.getDate() - 13 + i);
    return dayKey(d);
  });
  const active = appts.filter(a => a.status !== "cancelled");
  const past = appts.filter(a => a.date < dayKey(today));
  const noShows = past.filter(a => a.status === "no-show").length;
  const done = past.filter(a => a.status === "completed").length;
  const hours = {};
  for (const a of active) hours[a.time] = (hours[a.time] || 0) + 1;

  res.json({
    days,
    bookingsByDay: days.map(d => active.filter(a => a.date === d).length),
    leadsByDay: days.map(d => leads.filter(l => String(l.at).slice(0, 10) === d).length),
    totals: {
      leads: leads.length,
      booked: leads.filter(l => l.stage === "Booked").length,
      conversion: leads.length ? Math.round(100 * leads.filter(l => l.stage === "Booked").length / leads.length) : 0,
      noShowRate: (noShows + done) ? Math.round(100 * noShows / (noShows + done)) : 0,
      revenue: appts.filter(a => a.payment_status === "paid").reduce((s, a) => s + Number(a.amount || 0), 0),
      pendingPayments: appts.filter(a => a.payment_status === "claimed").length,
    },
    busiestHours: Object.entries(hours).sort((a, b) => b[1] - a[1]).slice(0, 5)
      .map(([time, count]) => ({ time, count })),
  });
}));

// ---------- Patients: merged profile + history per phone ----------
app.get("/api/patients", scoped(async (clinicId, req, res) => {
  res.json(await patientProfiles(clinicId));
}));

app.patch("/api/patients/:phone", scoped(async (clinicId, req, res) => {
  const { notes, name, plan } = req.body || {};
  await setPatientExtras(clinicId, req.params.phone, { notes, name, plan });
  res.json({ ok: true });
}));

// Auto-schedule the saved treatment plan: N sessions/week for M weeks,
// spread across free slots in the doctor's calendar.
app.post("/api/patients/:phone/schedule-plan", scoped(async (clinicId, req, res) => {
  const phone = req.params.phone;
  const profile = (await patientProfiles(clinicId)).find(p => p.phone === phone);
  const plan = req.body?.plan || profile?.plan;
  if (!plan?.per_week || !plan?.weeks) {
    return res.status(400).json({ error: "save a plan first (sessions/week and duration)" });
  }
  const result = await schedulePlan(clinicId, {
    phone,
    name: profile?.name || null,
    service: plan.service || profile?.service || "Treatment",
    perWeek: Number(plan.per_week),
    weeks: Number(plan.weeks),
    preferredTime: plan.preferred_time || null,
  });
  await upsertLead(clinicId, phone, { stage: "Booked" });
  res.json(result);
}));

// ---------- Broadcasts / campaigns (+ recall segments) ----------
// One message → a filtered slice of the clinic's patients. The "recall"
// segments (inactive, unfinished plan) turn this into a reactivation tool.
const DAY = 24 * 3600 * 1000;
const SEGMENTS = [
  { id: "all",             label: "All patients" },
  { id: "booked-upcoming", label: "Upcoming appointments" },
  { id: "inactive-90d",    label: "Recall · not seen in 90 days" },
  { id: "unfinished-plan", label: "Recall · unfinished treatment plan" },
  { id: "leads-open",      label: "Open leads (not yet booked)" },
];

async function recipientsForSegment(clinicId, segment) {
  const profiles = await patientProfiles(clinicId);
  const today = new Date().toISOString().slice(0, 10);
  const ninetyAgo = new Date(Date.now() - 90 * DAY).toISOString().slice(0, 10);
  const pick = (p) => ({ phone: p.phone, name: p.name });
  const hasUpcoming = (p) => p.visits.some(v => v.status === "confirmed" && v.date >= today);
  const lastVisit = (p) => p.visits.map(v => v.date).sort().at(-1) || null;

  switch (segment) {
    case "booked-upcoming":
      return profiles.filter(hasUpcoming).map(pick);
    case "inactive-90d":
      return profiles.filter(p =>
        p.visits.length && !hasUpcoming(p) && lastVisit(p) && lastVisit(p) < ninetyAgo).map(pick);
    case "unfinished-plan":
      return profiles.filter(p => {
        if (!p.plan?.per_week || !p.plan?.weeks) return false;
        const planned = Number(p.plan.per_week) * Number(p.plan.weeks);
        const done = p.visits.filter(v => v.status !== "cancelled").length;
        return done < planned;
      }).map(pick);
    case "leads-open":
      return profiles.filter(p => ["New", "Engaged", "Qualified"].includes(p.stage)).map(pick);
    default: // "all"
      return profiles.map(pick);
  }
}

app.get("/api/broadcast/segments", scoped(async (clinicId, req, res) => {
  const segments = [];
  for (const s of SEGMENTS) {
    segments.push({ ...s, count: (await recipientsForSegment(clinicId, s.id)).length });
  }
  res.json({ segments, history: await listBroadcasts(clinicId) });
}));

app.post("/api/broadcast", scoped(async (clinicId, req, res) => {
  const { segment = "all", message } = req.body || {};
  if (!message?.trim()) return res.status(400).json({ error: "message is required" });
  const recipients = await recipientsForSegment(clinicId, segment);
  if (!recipients.length) return res.status(400).json({ error: "no patients match this segment" });
  const creds = await whatsappCreds(clinicId);
  let sent = 0, failed = 0;
  for (const r of recipients) {
    try {
      await addMessage(clinicId, r.phone, "staff", message.trim());
      await sendWhatsApp(r.phone, message.trim(), creds);
      sent++;
    } catch (e) { failed++; console.error("broadcast to", r.phone, "failed:", e.message); }
  }
  const broadcast = await logBroadcast(clinicId, { segment, message: message.trim(), sent, failed });
  res.json({ ok: true, sent, failed, total: recipients.length, broadcast });
}));

// ---------- Digital prescriptions (EMR-lite) ----------
function formatPrescription(clinic, rx) {
  const lines = [`📋 *Prescription — ${clinic?.name || "Clinic"}*`];
  if (clinic?.doctor) lines.push(`🩺 ${clinic.doctor}`);
  if (rx.name) lines.push(`Patient: ${rx.name}`);
  if (rx.diagnosis) lines.push(`\nDiagnosis: ${rx.diagnosis}`);
  if (rx.medicines) lines.push(`\n💊 Medicines:\n${rx.medicines}`);
  if (rx.advice) lines.push(`\n📝 Advice:\n${rx.advice}`);
  if (rx.follow_up) lines.push(`\n📅 Follow-up: ${rx.follow_up}`);
  lines.push(`\nGet well soon! 🌿`);
  return lines.join("\n");
}

app.get("/api/prescriptions", scoped(async (clinicId, req, res) => {
  res.json(await listPrescriptions(clinicId, req.query.phone || null));
}));

app.post("/api/prescriptions", scoped(async (clinicId, req, res) => {
  const { phone, name, appointment_id, diagnosis, medicines, advice, follow_up } = req.body || {};
  if (!phone) return res.status(400).json({ error: "phone is required" });
  if (!medicines?.trim() && !advice?.trim() && !follow_up?.trim()) {
    return res.status(400).json({ error: "add at least a medicine, advice, or follow-up" });
  }
  const rx = await addPrescription(clinicId, { phone, name, appointment_id, diagnosis, medicines, advice, follow_up });
  // Deliver to the patient on WhatsApp + log it to their chat thread.
  try {
    const clinic = await getClinicInfo(clinicId);
    const text = formatPrescription(clinic, rx);
    await addMessage(clinicId, phone, "staff", text);
    await sendWhatsApp(phone, text, await whatsappCreds(clinicId));
  } catch (e) { console.error("prescription send failed:", e.message); }
  res.json(rx);
}));

// ---------- WhatsApp (doctor side: request a connection) ----------
// Doctors only submit the number they want the bot on; the founder
// connects it to Meta from the founder console.
app.get("/api/settings/whatsapp", scoped(async (clinicId, req, res) => {
  const s = await getWhatsAppSettings(clinicId);
  res.json({
    number: s.number,
    connected: Boolean(s.hasToken && s.phoneNumberId),
  });
}));

app.patch("/api/settings/whatsapp", scoped(async (clinicId, req, res) => {
  const { number } = req.body || {};
  await setWhatsAppSettings(clinicId, { number });
  res.json({ ok: true });
}));

// ---------- Founder console (platform-wide, founder accounts only) ----------
const FOUNDERS = (process.env.FOUNDER_EMAILS ||
  "berrybooked@gmail.com,anushkaj2211@gmail.com,anushka22112005@gmail.com")
  .split(",").map(e => e.trim().toLowerCase()).filter(Boolean);

// 0 = not signed in, 1 = signed in but not founder, 2 = founder
async function founderLevel(req) {
  if (!usingSupabase) return 2; // local demo mode
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  const user = await userFromToken(token);
  if (!user) return 0;
  return FOUNDERS.includes((user.email || "").toLowerCase()) ? 2 : 1;
}

const founderOnly = (fn) => async (req, res) => {
  try {
    const level = await founderLevel(req);
    if (level === 0) return res.status(401).json({ error: "sign in first" });
    if (level === 1) return res.status(403).json({ error: "founder access only" });
    await fn(req, res);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
};

app.get("/api/founder/stats", founderOnly(async (req, res) => {
  const stats = await founderStats();
  res.json({
    ...stats,
    webhookUrl: `${req.protocol}://${req.get("host")}/webhook`,
    verifyToken: process.env.WHATSAPP_VERIFY_TOKEN || "berrybooked-verify",
  });
}));

// Founder connects a clinic's number to the WhatsApp bot.
app.patch("/api/founder/clinics/:clinicId/whatsapp", founderOnly(async (req, res) => {
  const { number, phoneNumberId, token } = req.body || {};
  await setWhatsAppSettings(req.params.clinicId, { number, phoneNumberId, token });
  res.json({ ok: true });
}));

// ---------- Calendar feed (subscribe from Google/Outlook once deployed) ----------
// Calendar apps can't send auth headers, so this uses ?clinic=<id>.
app.get("/api/calendar.ics", async (req, res) => {
  try {
    const clinicId = req.query.clinic || await defaultClinicId();
    if (!clinicId) return res.status(404).send("no clinic");
    const clinic = await getClinicInfo(clinicId);
    const appts = await listAppointments(clinicId);
    const toStamp = (date, time, addHours = 0) => {
      const m = String(time).match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
      let h = m ? parseInt(m[1], 10) : 9;
      const min = m ? m[2] : "00";
      const ap = m ? m[3].toUpperCase() : "AM";
      if (ap === "PM" && h < 12) h += 12;
      if (ap === "AM" && h === 12) h = 0;
      return date.replaceAll("-", "") + "T" + String(h + addHours).padStart(2, "0") + min + "00";
    };
    const events = appts
      .filter(a => a.status !== "cancelled")
      .map(a => [
        "BEGIN:VEVENT",
        `UID:${a.id}@berrybooked`,
        `DTSTART:${toStamp(a.date, a.time)}`,
        `DTEND:${toStamp(a.date, a.time, 1)}`,
        `SUMMARY:${a.name || a.phone} — ${a.service || "appointment"}`,
        `DESCRIPTION:Booked via BerryBooked. Patient: ${a.phone}`,
        `LOCATION:${clinic?.address || ""}`,
        "END:VEVENT",
      ].join("\r\n"));
    res.type("text/calendar").send(
      ["BEGIN:VCALENDAR", "VERSION:2.0", `PRODID:-//BerryBooked//${clinic?.name || "clinic"}//EN`,
       `X-WR-CALNAME:${clinic?.name || "BerryBooked"} — BerryBooked`, ...events, "END:VCALENDAR"].join("\r\n"));
  } catch (e) {
    console.error(e);
    res.status(500).send("calendar error");
  }
});

// ---------- WhatsApp Cloud API webhook ----------
mountWhatsApp(app);

// ---------- Health check (deployment platforms ping this) ----------
app.get("/health", (req, res) => res.json({ ok: true, storage: usingSupabase ? "supabase" : "json" }));

// ---------- Appointment reminders (24h + 1h, with action buttons) ----------
const REMINDER_BUTTONS = [
  { id: "Confirm", title: "Confirm ✅" },
  { id: "Reschedule", title: "Reschedule 📅" },
  { id: "Cancel", title: "Cancel ❌" },
];

function apptDateTime(a) {
  const m = String(a.time).match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
  let h = m ? parseInt(m[1], 10) : 9;
  const min = m ? m[2] : "00";
  if (m && m[3].toUpperCase() === "PM" && h < 12) h += 12;
  if (m && m[3].toUpperCase() === "AM" && h === 12) h = 0;
  return new Date(`${a.date}T${String(h).padStart(2, "0")}:${min}:00`);
}

let reminderColumnsMissing = false;
async function reminderTick() {
  if (reminderColumnsMissing) return;
  try {
    const appts = await upcomingConfirmed();
    for (const a of appts) {
      const minsAway = (apptDateTime(a) - Date.now()) / 60000;
      if (minsAway <= 0) continue;
      let flag = null, when = null;
      if (minsAway <= 65 && !a.reminder1_sent) {
        flag = "reminder1_sent"; when = `in about an hour (${a.time})`;
      } else if (minsAway > 65 && minsAway <= 1440 && !a.reminder24_sent) {
        flag = "reminder24_sent";
        when = a.date === new Date().toISOString().slice(0, 10) ? `today at ${a.time}` : `tomorrow at ${a.time}`;
      }
      if (!flag) continue;
      const marked = await markReminderSent(a.clinic_id, a.id, flag);
      if (!marked) {
        reminderColumnsMissing = true;
        console.error("Reminders disabled: run migration-4-reminders-payments.sql, then restart.");
        return;
      }
      const clinic = await getClinicInfo(a.clinic_id);
      const text = `⏰ Reminder: your ${a.service || "appointment"} at ${clinic?.name || "the clinic"} is ${when}.` +
        (clinic?.address ? `\n📍 ${clinic.address}` : "") +
        `\nSee you there!`;
      await addMessage(a.clinic_id, a.phone, "ai", text);
      await sendWhatsApp(a.phone, text, await whatsappCreds(a.clinic_id), REMINDER_BUTTONS);
      console.log(`reminder (${flag}) sent → ${a.phone} for ${a.date} ${a.time}`);
    }
  } catch (e) {
    console.error("reminderTick:", e.message);
  }
}
setInterval(reminderTick, 60_000);
setTimeout(reminderTick, 5_000); // first pass shortly after boot

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`
BerryBooked is running!

   Login:       http://localhost:${PORT}/login.html
   Dashboard:   http://localhost:${PORT}/dashboard.html
   Test chat:   http://localhost:${PORT}/simulator.html
   Webhook:     http://localhost:${PORT}/webhook  (for WhatsApp later)

   AI mode:     ${process.env.GEMINI_API_KEY ? "LLM (Gemini)" : "rule-based fallback (set GEMINI_API_KEY for LLM)"}
   WhatsApp:    ${process.env.WHATSAPP_TOKEN ? "connected" : "not configured yet (simulator still works)"}
   Storage:     ${usingSupabase ? "Supabase (multi-tenant — each user sees their own clinic)" : "local db.json (shared demo data — set SUPABASE_SECRET_KEY for multi-tenant)"}
   Auth:        ${process.env.SUPABASE_URL ? "Supabase (email + phone + Google)" : "local login (set SUPABASE_URL for Google/phone sign-in)"}
`);
});
