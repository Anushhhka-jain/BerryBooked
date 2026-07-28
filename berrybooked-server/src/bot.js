// ============================================================
// bot.js — the AI receptionist brain, clinic-scoped
// LLM-first (Gemini API) with a rule-based fallback so the
// demo works even with no API key. Booking is a deterministic
// state machine — the LLM talks, the code books. Never let an
// LLM invent appointment slots.
//
// Replies are { text, buttons? } — buttons render as quick-reply
// chips in the simulator and native buttons on WhatsApp. A button
// "click" just sends its title back as text, so no extra parsing.
// ============================================================
import {
  getClinicInfo, getMessages, addMessage,
  upsertLead, setConversationName, setPatientExtras,
  getHandoff, setHandoff, listAppointments, updateAppointment,
} from "./store.js";
import { availableSlots, book, parseTime, parseDay } from "./booking.js";

const sessions = {}; // `${clinicId}:${phone}` -> { pending, awaiting }

function session(clinicId, phone) {
  const key = clinicId + ":" + phone;
  if (!sessions[key]) sessions[key] = { pending: {}, awaiting: null };
  return sessions[key];
}

function priceList(clinic) {
  return Object.entries(clinic.pricing || {}).map(([k, v]) => `${k} ₹${v}`).join(" · ");
}

const msg = (text, buttons) => ({ text, buttons });

function slotButtons(slots) {
  return slots.slice(0, 3).map(s => ({ id: s.time, title: s.time }));
}

// ------------------------------------------------------------
// Main entry: patient text in → { text, buttons } out
// ------------------------------------------------------------
export async function handleMessage(clinicId, phone, text) {
  const clinic = await getClinicInfo(clinicId);
  if (!clinic) return msg("Sorry, this clinic is not set up yet.");

  await addMessage(clinicId, phone, "patient", text);
  await upsertLead(clinicId, phone, {});

  // Doctor has taken over this chat — the bot stays quiet.
  if (await getHandoff(clinicId, phone)) return msg(null);

  const s = session(clinicId, phone);
  let reply =
    (await careFlows(clinicId, phone, text, clinic)) ||
    (await bookingFlow(clinicId, phone, text, s, clinic)) ||
    msg(await aiReply(clinicId, phone, text, clinic));

  if (typeof reply === "string") reply = msg(reply);
  if (reply.text) await addMessage(clinicId, phone, "ai", reply.text);
  return reply;
}

// ------------------------------------------------------------
// Confirm / cancel / reschedule / handoff / payment claims
// ------------------------------------------------------------
async function nextAppointment(clinicId, phone) {
  const today = new Date().toISOString().slice(0, 10);
  return (await listAppointments(clinicId))
    .filter(a => a.phone === phone && a.status === "confirmed" && a.date >= today)
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))[0] || null;
}

async function careFlows(clinicId, phone, text, clinic) {
  const t = text.toLowerCase().trim();
  const s = session(clinicId, phone);

  // "talk to a human" → pause the bot, doctor replies from dashboard
  if (/\b(human|real person|talk to|speak (to|with)|baat karni|se baat)\b.*\b(doctor|dr|someone|person|staff)\b|\btalk to (a )?(human|doctor)\b/i.test(t)) {
    try { await setHandoff(clinicId, phone, true); } catch (e) { console.error(e.message); }
    return msg(`Of course! I've notified ${clinic.doctor || "the doctor"} — they'll reply right here shortly. 🧑‍⚕️`);
  }

  // reminder button: Confirm
  if (/^(confirm|confirmed|yes,? i('|a)m coming|✅)/i.test(t)) {
    const appt = await nextAppointment(clinicId, phone);
    if (!appt) return msg("You have no upcoming appointment — want me to book one?");
    return msg(`Great, see you on ${appt.date} at ${appt.time}! 🙌`);
  }

  // Cancel → cancel + recovery offer
  if (/\bcancel\b/.test(t) && !/\bnot cancel/.test(t)) {
    const appt = await nextAppointment(clinicId, phone);
    if (!appt) return msg("I couldn't find an upcoming appointment to cancel. Anything else I can help with?");
    s.awaiting = null; s.postBooking = null; // drop any pending intake/payment step
    await updateAppointment(clinicId, appt.id, { status: "cancelled" });
    const rec = await recoveryOffer(clinicId, phone, appt.service);
    return msg(`Done — your ${appt.time} appointment on ${appt.date} is cancelled. ${rec.text}`, rec.buttons);
  }

  // Reschedule → cancel + offer new slots
  if (/\b(reschedul\w*|change (my )?(appointment|time|slot)|postpone|shift (my )?appointment)\b/.test(t)) {
    const appt = await nextAppointment(clinicId, phone);
    if (!appt) return msg("You have no upcoming appointment — want me to book a fresh one?");
    s.awaiting = null; s.postBooking = null;
    await updateAppointment(clinicId, appt.id, { status: "cancelled" });
    const rec = await recoveryOffer(clinicId, phone, appt.service);
    return msg(`No problem — let's find you a better time. ${rec.text}`, rec.buttons);
  }

  // "I've paid" → mark the payment as claimed for the doctor to verify
  if (/\b(i('|`)?ve paid|payment (is )?done|paid ✅|just paid)\b/.test(t) || t === "i've paid ✅") {
    const appts = (await listAppointments(clinicId))
      .filter(a => a.phone === phone && a.payment_status === "pending")
      .sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
    if (!appts.length) return msg("Thanks! I don't see a pending payment, but I've let the clinic know.");
    try { await updateAppointment(clinicId, appts[0].id, { payment_status: "claimed" }); } catch (e) { console.error(e.message); }
    return msg(`Thank you! 🙏 I've noted your payment — ${clinic.doctor || "the clinic"} will confirm it shortly.`);
  }

  return null;
}

/**
 * After a cancellation / no-show, offer the next open slots so the
 * patient rebooks in one tap. Also used by the dashboard when the
 * doctor marks someone as cancelled or no-show.
 */
export async function recoveryOffer(clinicId, phone, service) {
  const s = session(clinicId, phone);
  s.pending = { service: service || s.pending.service, dayOffset: 0 };
  s.awaiting = "time";
  let slots = await availableSlots(clinicId, 0);
  let when = "today";
  if (!slots.length) { slots = await availableSlots(clinicId, 1); when = "tomorrow"; s.pending.dayOffset = 1; }
  if (!slots.length) return msg("Want me to find you a new time later this week? Just tell me a day that works.");
  return msg(`Here are the next open slots ${when}: ${slots.slice(0, 4).map(x => x.time).join(", ")}. Which one works?`,
    slotButtons(slots));
}

// ------------------------------------------------------------
// Booking state machine
// ------------------------------------------------------------
async function bookingFlow(clinicId, phone, text, s, clinic) {
  const t = text.toLowerCase();

  // Step: we asked for the visit reason (pre-visit intake) → save it.
  // careFlows already handled control words (cancel/paid/human) above,
  // so anything reaching here is the patient's answer.
  if (s.awaiting === "intake") {
    s.awaiting = null;
    const reason = text.trim();
    try {
      await setPatientExtras(clinicId, phone, {
        intake: { reason, collected_at: new Date().toISOString() },
      });
    } catch (e) { console.error("intake save failed:", e.message); }
    return msg(`Thank you! 🙏 I've shared that with ${clinic.doctor || "the doctor"} so they're ready for you. See you at your appointment!`);
  }

  // Step: we asked for their name → this message IS the name
  if (s.awaiting === "name") {
    const name = text.trim().replace(/^(i am|i'm|my name is|this is)\s+/i, "");
    s.awaiting = null;
    const p = s.pending;
    const appt = await book(clinicId, { phone, name, service: p.service || "Consultation", dayOffset: p.dayOffset ?? 0, time: p.time });
    await setConversationName(clinicId, phone, name);
    if (!appt) {
      s.awaiting = "time";
      const slots = await availableSlots(clinicId, p.dayOffset ?? 0);
      return msg(`Thanks ${name}! That slot just got taken 😔 — here's what's still open ${p.dayOffset ? "tomorrow" : "today"}: ${slots.slice(0, 4).map(x => x.time).join(", ")}. Which one works?`,
        slotButtons(slots));
    }
    await upsertLead(clinicId, phone, { name, service: p.service || "Consultation", stage: "Booked" });
    s.pending = {};

    let confirmation = `Done! ✅ ${name}, you're booked for ${appt.date === todayKey() ? "today" : appt.date === tomorrowKey() ? "tomorrow" : appt.date} at ${appt.time} with ${clinic.doctor || "the doctor"}.` +
      (clinic.address ? `\n\n📍 ${clinic.address}` : "") +
      `\n\nPlease arrive 5 minutes early. You'll get a reminder before your session. See you soon! 😊`;

    // Pre-visit intake: the next reply becomes the visit reason, saved to
    // the patient profile so the doctor has context before the appointment.
    s.awaiting = "intake";
    confirmation += `\n\nTo help ${clinic.doctor || "the doctor"} prepare, what's the main reason for your visit? (e.g. "lower back pain for 2 weeks")`;

    // Payment ask (if the clinic has a UPI id and the service has a price)
    const amount = priceFor(clinic, p.service);
    if (clinic.upi_id && amount) {
      try {
        await updateAppointment(clinicId, appt.id, { payment_status: "pending", amount });
        const upi = `upi://pay?pa=${encodeURIComponent(clinic.upi_id)}&pn=${encodeURIComponent(clinic.name)}&am=${amount}&tn=${encodeURIComponent(appt.service || "appointment")}`;
        confirmation += `\n\n💳 Consultation fee: ₹${amount}\nPay via UPI: ${upi}\n(or pay at the clinic)`;
        return msg(confirmation, [{ id: "I've paid ✅", title: "I've paid ✅" }]);
      } catch { /* migration-4 not run — skip the payment ask */ }
    }
    return msg(confirmation);
  }

  // Step: we asked for a time → try to parse one
  if (s.awaiting === "time") {
    const time = parseTime(text);
    const day = parseDay(text);
    if (day !== null) s.pending.dayOffset = day;
    if (time) {
      const slots = await availableSlots(clinicId, s.pending.dayOffset ?? 0);
      if (!slots.some(x => x.time === time)) {
        return msg(`${time} is already taken — still open: ${slots.slice(0, 4).map(x => x.time).join(", ")}. Which works for you?`,
          slotButtons(slots));
      }
      s.pending.time = time;
      s.awaiting = "name";
      return msg(`Great, ${time} it is! Can I get your full name to confirm the booking?`);
    }
    return null; // they asked something else mid-flow — let the AI answer
  }

  // Step: fresh booking intent detected
  if (/(book|appointment|slot|available|availability|schedule|visit|aana|milna)/i.test(t)) {
    const day = parseDay(text) ?? 0;
    const time = parseTime(text);
    s.pending.dayOffset = day;
    if (!s.pending.service) s.pending.service = detectService(t) || "New patient consultation";

    const slots = await availableSlots(clinicId, day);
    if (time && slots.some(x => x.time === time)) {
      s.pending.time = time;
      s.awaiting = "name";
      return msg(`${time} ${day ? "tomorrow" : "today"} is available! Can I get your full name to confirm?`);
    }
    if (!slots.length) return msg(`We're fully booked ${day ? "tomorrow" : "today"} 😔 — want me to check ${day ? "the day after" : "tomorrow"}?`);
    s.awaiting = "time";
    return msg(`We'd love to see you! Open slots ${day ? "tomorrow" : "today"}: ${slots.slice(0, 4).map(x => x.time).join(", ")}. Which time works for you?`,
      slotButtons(slots));
  }

  return null;
}

function priceFor(clinic, service) {
  const pricing = clinic.pricing || {};
  const s = (service || "").toLowerCase();
  for (const [k, v] of Object.entries(pricing)) {
    if (s && (s.includes(k.toLowerCase()) || k.toLowerCase().includes(s))) return v;
  }
  for (const [k, v] of Object.entries(pricing)) {
    if (k.toLowerCase().includes("consult")) return v;
  }
  return null;
}

function detectService(t) {
  if (/back/.test(t)) return "Back pain treatment";
  if (/knee/.test(t)) return "Knee rehab";
  if (/shoulder/.test(t)) return "Shoulder treatment";
  if (/neck/.test(t)) return "Neck pain treatment";
  if (/home/.test(t)) return "Home visit";
  if (/sport/.test(t)) return "Sports injury";
  return null;
}

function todayKey() { return new Date().toISOString().slice(0, 10); }
function tomorrowKey() {
  const d = new Date(); d.setDate(d.getDate() + 1);
  return d.toISOString().slice(0, 10);
}

// ------------------------------------------------------------
// AI reply — delegated to the Python AI service (ai_service/).
// The service owns the system prompt + Gemini call + rule fallback.
// If it's unreachable, we degrade to the local rule-based reply so
// chats never break.
// ------------------------------------------------------------
async function aiReply(clinicId, phone, text, clinic) {
  const base = process.env.AI_SERVICE_URL || "http://localhost:8000";
  try {
    const history = await getMessages(clinicId, phone);
    const res = await fetch(`${base}/reply`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        clinic,
        history: history.slice(-12).map(m => ({ from: m.from, text: m.text })),
        text,
      }),
    });
    if (!res.ok) throw new Error(`AI service responded ${res.status}`);
    const data = await res.json();
    if (data.text) return data.text;
  } catch (e) {
    console.error("AI service error, using local fallback:", e.message);
  }
  return fallbackReply(text, clinic);
}

function fallbackReply(text, clinic) {
  const t = text.toLowerCase();
  if (/(price|cost|charge|fee|kitna|much)/.test(t))
    return `Here's our pricing: ${priceList(clinic) || "the doctor will share pricing at your visit"}. Would you like to book a slot?`;
  if (/(time|hour|open|close|timing|kab)/.test(t))
    return `We're open ${clinic.hours || "Mon–Sat, 9 AM – 8 PM"}. Want me to check available slots for you?`;
  if (/(where|address|location|kaha|reach)/.test(t))
    return `We're at ${clinic.address || "the clinic — I'll share directions"} 📍 Want to book a visit?`;
  if (/(home visit|home)/.test(t))
    return `Yes, we do home visits (post-surgery rehab and mobility cases). Which area are you in?`;
  if (/(pain|hurt|injury|serious|treat|cure|dard)/.test(t))
    return `That's exactly the kind of thing ${clinic.doctor || "the doctor"} can assess properly in a consultation. Shall I check today's available slots for you?`;
  if (/(hi|hello|hey|namaste)/.test(t))
    return `Hello! 👋 Welcome to ${clinic.name}. I can help with appointments, pricing, and timings. What can I do for you?`;
  if (/(thank|thanks|shukriya)/.test(t))
    return `You're welcome! Take care 😊`;
  return `I can help with appointments, pricing, timings, and directions for ${clinic.name}. What would you like to know?`;
}
