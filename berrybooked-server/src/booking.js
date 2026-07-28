// ============================================================
// booking.js — slot engine, clinic-scoped
// (swap free/busy source for Google Calendar later)
// ============================================================
import { getClinicInfo, listAppointments, addAppointment } from "./store.js";

const SLOT_MINUTES = 60;
const DEFAULT_OPEN = 9;   // 9 AM
const DEFAULT_CLOSE = 20; // 8 PM

function dateKey(d) {
  return d.toISOString().slice(0, 10); // YYYY-MM-DD
}

export function labelFor(dayOffset) {
  return dayOffset === 0 ? "today" : dayOffset === 1 ? "tomorrow" : dateKey(addDays(new Date(), dayOffset));
}

function addDays(d, n) {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

function fmt(hour) {
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12}:00 ${hour < 12 ? "AM" : "PM"}`;
}

/** Available slots for a clinic on a given day offset (0=today, 1=tomorrow). */
export async function availableSlots(clinicId, dayOffset = 0) {
  const clinic = await getClinicInfo(clinicId);
  const open = clinic?.open_hour ?? DEFAULT_OPEN;
  const close = clinic?.close_hour ?? DEFAULT_CLOSE;
  const appts = await listAppointments(clinicId);
  const date = dateKey(addDays(new Date(), dayOffset));
  const now = new Date();
  const slots = [];

  for (let h = open; h < close; h += SLOT_MINUTES / 60) {
    // skip past hours if today
    if (dayOffset === 0 && h <= now.getHours()) continue;
    const time = fmt(h);
    const taken = appts.some(a => a.date === date && a.time === time && a.status !== "cancelled");
    if (!taken) slots.push({ date, time, hour: h });
  }
  return slots;
}

/** Try to book. Returns appointment or null if slot taken. */
export async function book(clinicId, { phone, name, service, dayOffset, time }) {
  const slots = await availableSlots(clinicId, dayOffset);
  const slot = slots.find(s => s.time.toLowerCase() === time.toLowerCase());
  if (!slot) return null;
  return addAppointment(clinicId, { phone, name, service, date: slot.date, time: slot.time });
}

/**
 * Auto-schedule a treatment plan: `perWeek` sessions a week for
 * `weeks` weeks, spread evenly, skipping Sundays and full days,
 * preferring the doctor-chosen time and otherwise taking the
 * nearest free slot on that day.
 */
export async function schedulePlan(clinicId, { phone, name, service, perWeek, weeks, preferredTime, startOffset = 1 }) {
  const total = Math.max(1, perWeek) * Math.max(1, weeks);
  const gap = Math.max(1, Math.round(7 / Math.max(1, perWeek)));
  const created = [];
  let offset = startOffset;
  let guard = 0;

  while (created.length < total && guard < weeks * 21 + 30) {
    guard++;
    const day = addDays(new Date(), offset);
    if (day.getDay() === 0) { offset++; continue; }   // Sunday — clinic closed
    const slots = await availableSlots(clinicId, offset);
    if (!slots.length) { offset++; continue; }        // fully booked that day
    const slot = (preferredTime && slots.find(s => s.time === preferredTime))
      || slots.reduce((best, s) =>                    // nearest to preferred, else earliest
           !preferredTime ? (best || s)
           : (!best || Math.abs(s.hour - prefHour(preferredTime)) < Math.abs(best.hour - prefHour(preferredTime)) ? s : best),
         null);
    const appt = await addAppointment(clinicId, {
      phone, name,
      service: `${service || "Treatment"} (session ${created.length + 1}/${total})`,
      date: slot.date, time: slot.time,
    });
    if (appt) { created.push(appt); offset += gap; }
    else offset++; // race on the slot — try next day
  }
  return { created, planned: total };
}

function prefHour(time) {
  const m = String(time).match(/(\d{1,2}):\d{2}\s*(AM|PM)/i);
  if (!m) return 12;
  let h = parseInt(m[1], 10);
  if (m[2].toUpperCase() === "PM" && h < 12) h += 12;
  if (m[2].toUpperCase() === "AM" && h === 12) h = 0;
  return h;
}

/** Parse a time like "5 pm", "5:00 PM", "17:00" from patient text. */
export function parseTime(text) {
  const m = text.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i);
  if (!m) return null;
  let h = parseInt(m[1], 10);
  const ap = (m[3] || "").toLowerCase();
  if (ap === "pm" && h < 12) h += 12;
  if (ap === "am" && h === 12) h = 0;
  if (!ap && h < 9) h += 12; // "at 5" in a clinic context = 5 PM
  if (h < DEFAULT_OPEN || h >= DEFAULT_CLOSE) return null;
  return fmt(h);
}

export function parseDay(text) {
  const t = text.toLowerCase();
  if (/(tomorrow|tmrw|tmr|kal)/.test(t)) return 1;
  if (/(today|aaj|now)/.test(t)) return 0;
  return null;
}
