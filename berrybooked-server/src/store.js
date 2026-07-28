// ============================================================
// store.js — clinic-scoped data layer, two backends:
//   • Supabase (multi-tenant, real) — when SUPABASE_URL +
//     SUPABASE_SECRET_KEY are set in .env
//   • JSON file (single shared demo store) — fallback, so the
//     app still runs offline with zero setup
// Every function takes clinicId first; the JSON backend ignores
// it (it has only one implicit clinic).
// ============================================================
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { createClient } from "@supabase/supabase-js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, "..", "data");
const FILE = path.join(DATA_DIR, "db.json");

const SUPA_URL = process.env.SUPABASE_URL;
const SUPA_SECRET = process.env.SUPABASE_SECRET_KEY;
export const usingSupabase = Boolean(SUPA_URL && SUPA_SECRET);

// Admin client: bypasses RLS — server-side only, never sent to browsers.
export const supaAdmin = usingSupabase
  ? createClient(SUPA_URL, SUPA_SECRET, { auth: { persistSession: false } })
  : null;

export const LOCAL_CLINIC_ID = "local";

// ------------------------------------------------------------
// JSON fallback backend
// ------------------------------------------------------------
const DEFAULTS = {
  clinic: {
    id: LOCAL_CLINIC_ID,
    name: "Kulkarni Physio Care",
    doctor: "Dr. Meera",
    address: "Shop 4, Sunshine Plaza, Andheri West, Mumbai",
    hours: "Mon–Sat, 9:00 AM – 8:00 PM",
    pricing: {
      "first consultation": 600,
      "follow-up session": 500,
      "8-session package": 3600,
      "home visit": 900,
    },
    speciality: "physiotherapy",
    open_hour: 9,
    close_hour: 20,
  },
  conversations: {}, // phone -> { name, messages: [{from, text, at}] }
  leads: [],         // { phone, name, service, stage, source, at }
  appointments: [],  // { id, phone, name, service, date, time, status }
  patients: {},      // phone -> { notes, plan, intake }
  broadcasts: [],    // { id, segment, message, sent, failed, at }
  prescriptions: [], // { id, phone, name, diagnosis, medicines, advice, follow_up, at }
};

function loadJSON() {
  if (!fs.existsSync(FILE)) return structuredClone(DEFAULTS);
  try {
    return { ...structuredClone(DEFAULTS), ...JSON.parse(fs.readFileSync(FILE, "utf8")) };
  } catch {
    return structuredClone(DEFAULTS);
  }
}

const db = usingSupabase ? null : loadJSON();

function saveJSON() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(db, null, 2));
}

// ------------------------------------------------------------
// Clinic info
// ------------------------------------------------------------
export async function getClinicInfo(clinicId) {
  if (!usingSupabase) return db.clinic;
  const { data: c, error } = await supaAdmin.from("clinics")
    .select("*").eq("id", clinicId).single();
  if (error || !c) return null;
  delete c.whatsapp_token; // sending creds never leave whatsappCreds()
  const { data: svcs } = await supaAdmin.from("services")
    .select("name, price").eq("clinic_id", clinicId);
  const pricing = {};
  for (const s of svcs || []) pricing[s.name] = Number(s.price);
  return { ...c, pricing };
}

/** First clinic in the system — demo default for the simulator/webhook. */
export async function defaultClinicId() {
  if (!usingSupabase) return LOCAL_CLINIC_ID;
  const { data } = await supaAdmin.from("clinics")
    .select("id").order("created_at").limit(1);
  return data?.[0]?.id || null;
}

/**
 * The clinic a signed-in user belongs to. If they have none yet
 * (signed up before clinics existed, or without a clinic name),
 * create one for them so every account gets its own workspace.
 */
const clinicCreations = new Map(); // user id -> in-flight creation promise

export async function ensureUserClinic(user) {
  if (!usingSupabase) return LOCAL_CLINIC_ID;
  const findExisting = async () => {
    const { data: m } = await supaAdmin.from("clinic_members")
      .select("clinic_id").eq("user_id", user.id)
      .order("created_at", { ascending: true }).limit(1);
    return m?.[0]?.clinic_id || null;
  };
  const existing = await findExisting();
  if (existing) return existing;

  // The dashboard fires several requests in parallel — serialize the
  // creation so a new user gets exactly ONE clinic, never duplicates.
  if (clinicCreations.has(user.id)) return clinicCreations.get(user.id);
  const creation = (async () => {
    const recheck = await findExisting();
    if (recheck) return recheck;
    const meta = user.user_metadata || {};
    const name = meta.clinic_name
      || (meta.full_name ? `${meta.full_name}'s Clinic` : `${(user.email || "My").split("@")[0]}'s Clinic`);
    const { data: clinic, error } = await supaAdmin.from("clinics")
      .insert({
        owner_id: user.id,
        name,
        doctor: meta.full_name || null,
        speciality: meta.specialty || null,
      })
      .select("id").single();
    if (error) throw new Error("could not create clinic: " + error.message);
    return clinic.id;
  })();
  clinicCreations.set(user.id, creation);
  try {
    return await creation;
  } finally {
    clinicCreations.delete(user.id);
  }
}

// ------------------------------------------------------------
// Conversations & messages
// ------------------------------------------------------------
export async function listConversations(clinicId) {
  if (!usingSupabase) {
    return Object.entries(db.conversations).map(([phone, c]) => ({
      phone,
      name: c.name || phone,
      handoff: Boolean(c.handoff),
      last: c.messages.at(-1)?.text || "",
      messages: c.messages,
    }));
  }
  const { data } = await supaAdmin.from("conversations")
    .select("*, messages(sender, text, created_at)")
    .eq("clinic_id", clinicId)
    .order("last_message_at", { ascending: false })
    .order("created_at", { referencedTable: "messages", ascending: true });
  return (data || []).map(c => ({
    phone: c.phone,
    name: c.patient_name || c.phone,
    handoff: Boolean(c.handoff),
    last: c.messages.at(-1)?.text || "",
    messages: c.messages.map(m => ({ from: m.sender, text: m.text, at: m.created_at })),
  }));
}

export async function getMessages(clinicId, phone) {
  if (!usingSupabase) return db.conversations[phone]?.messages || [];
  const { data } = await supaAdmin.from("conversations")
    .select("messages(sender, text, created_at)")
    .eq("clinic_id", clinicId).eq("phone", phone)
    .order("created_at", { referencedTable: "messages", ascending: true })
    .maybeSingle();
  return (data?.messages || []).map(m => ({ from: m.sender, text: m.text, at: m.created_at }));
}

async function ensureConversation(clinicId, phone) {
  if (!usingSupabase) {
    if (!db.conversations[phone]) db.conversations[phone] = { name: null, messages: [] };
    return db.conversations[phone];
  }
  const { data, error } = await supaAdmin.from("conversations")
    .upsert({ clinic_id: clinicId, phone }, { onConflict: "clinic_id,phone", ignoreDuplicates: false })
    .select("id").single();
  if (error) throw new Error(error.message);
  return data;
}

export async function addMessage(clinicId, phone, from, text) {
  const sender = from === "ai" ? "bot" : from;
  if (!usingSupabase) {
    const c = await ensureConversation(clinicId, phone);
    c.messages.push({ from: sender, text, at: new Date().toISOString() });
    saveJSON();
    return;
  }
  const convo = await ensureConversation(clinicId, phone);
  await supaAdmin.from("messages").insert({ conversation_id: convo.id, sender, text });
}

export async function setConversationName(clinicId, phone, name) {
  if (!usingSupabase) {
    const c = await ensureConversation(clinicId, phone);
    c.name = name;
    saveJSON();
    return;
  }
  await ensureConversation(clinicId, phone);
  await supaAdmin.from("conversations")
    .update({ patient_name: name })
    .eq("clinic_id", clinicId).eq("phone", phone);
}

// ------------------------------------------------------------
// Leads
// ------------------------------------------------------------
export async function listLeads(clinicId) {
  if (!usingSupabase) return db.leads;
  const { data } = await supaAdmin.from("leads")
    .select("phone, name, service, stage, source, created_at")
    .eq("clinic_id", clinicId)
    .order("created_at", { ascending: false });
  return (data || []).map(l => ({ ...l, at: l.created_at }));
}

export async function upsertLead(clinicId, phone, patch = {}) {
  if (!usingSupabase) {
    let lead = db.leads.find(l => l.phone === phone);
    if (!lead) {
      lead = { phone, name: null, service: null, stage: "New", source: "WhatsApp", at: new Date().toISOString() };
      db.leads.unshift(lead);
    }
    for (const [k, v] of Object.entries(patch)) if (v !== undefined) lead[k] = v;
    saveJSON();
    return lead;
  }
  const row = { clinic_id: clinicId, phone };
  if (patch.name !== undefined) row.name = patch.name;
  if (patch.service !== undefined) row.service = patch.service;
  if (patch.stage !== undefined) row.stage = patch.stage;
  const { data: existing } = await supaAdmin.from("leads")
    .select("id").eq("clinic_id", clinicId).eq("phone", phone).maybeSingle();
  if (existing) {
    const upd = { ...row, updated_at: new Date().toISOString() };
    delete upd.clinic_id; delete upd.phone;
    if (Object.keys(upd).length > 1) {
      await supaAdmin.from("leads").update(upd)
        .eq("clinic_id", clinicId).eq("phone", phone);
    }
  } else {
    await supaAdmin.from("leads").insert(row);
  }
}

// ------------------------------------------------------------
// Appointments
// ------------------------------------------------------------
export async function listAppointments(clinicId) {
  if (!usingSupabase) return db.appointments;
  const { data } = await supaAdmin.from("appointments")
    .select("*").eq("clinic_id", clinicId)
    .order("date").order("time");
  return data || [];
}

/** All confirmed future/today appointments, platform-wide (reminder scheduler). */
export async function upcomingConfirmed() {
  const today = new Date().toISOString().slice(0, 10);
  if (!usingSupabase) {
    return db.appointments
      .filter(a => a.status === "confirmed" && a.date >= today)
      .map(a => ({ ...a, clinic_id: LOCAL_CLINIC_ID }));
  }
  const { data } = await supaAdmin.from("appointments")
    .select("*").eq("status", "confirmed").gte("date", today);
  return data || [];
}

/** Mark a reminder as sent. Returns false if the columns are missing. */
export async function markReminderSent(clinicId, apptId, flag) {
  if (!usingSupabase) {
    const a = db.appointments.find(x => x.id === apptId);
    if (a) { a[flag] = true; saveJSON(); }
    return true;
  }
  const { error } = await supaAdmin.from("appointments")
    .update({ [flag]: true }).eq("clinic_id", clinicId).eq("id", apptId);
  return !error;
}

/** Mark that we've asked this visit for a review. False if column missing. */
export async function markReviewSent(clinicId, apptId) {
  if (!usingSupabase) {
    const a = db.appointments.find(x => x.id === apptId);
    if (a) { a.review_sent = true; saveJSON(); }
    return true;
  }
  const { error } = await supaAdmin.from("appointments")
    .update({ review_sent: true }).eq("clinic_id", clinicId).eq("id", apptId);
  return !error;
}

// ------------------------------------------------------------
// Human handoff (bot paused, doctor replying live)
// ------------------------------------------------------------
export async function getHandoff(clinicId, phone) {
  if (!usingSupabase) return Boolean(db.conversations[phone]?.handoff);
  const { data } = await supaAdmin.from("conversations")
    .select("handoff").eq("clinic_id", clinicId).eq("phone", phone).maybeSingle();
  return Boolean(data?.handoff);
}

export async function setHandoff(clinicId, phone, on) {
  if (!usingSupabase) {
    const c = db.conversations[phone];
    if (c) { c.handoff = on; saveJSON(); }
    return;
  }
  await ensureConversation(clinicId, phone);
  const { error } = await supaAdmin.from("conversations")
    .update({ handoff: on }).eq("clinic_id", clinicId).eq("phone", phone);
  if (error) throw new Error(error.message + " — run migration-4-reminders-payments.sql");
}

/** Update the doctor/clinic profile fields shown on the dashboard. */
export async function updateClinicInfo(clinicId, patch = {}) {
  const allowed = ["name", "doctor", "speciality", "address", "hours"];
  const clean = {};
  for (const k of allowed) if (patch[k] !== undefined) clean[k] = patch[k];
  if (!Object.keys(clean).length) return;
  if (!usingSupabase) { Object.assign(db.clinic, clean); saveJSON(); return; }
  const { error } = await supaAdmin.from("clinics").update(clean).eq("id", clinicId);
  if (error) throw new Error(error.message);
}

/** Clinic-editable settings beyond WhatsApp (UPI id, Google review link). */
export async function setClinicSettings(clinicId, { upi_id, google_review_url } = {}) {
  const patch = {};
  if (upi_id !== undefined) patch.upi_id = upi_id;
  if (google_review_url !== undefined) patch.google_review_url = google_review_url;
  if (!Object.keys(patch).length) return;
  if (!usingSupabase) { Object.assign(db.clinic, patch); saveJSON(); return; }
  const { error } = await supaAdmin.from("clinics").update(patch).eq("id", clinicId);
  if (error) throw new Error(error.message +
    (error.message.includes("google_review_url") ? " — run migration-5-engagement.sql" : " — run migration-4-reminders-payments.sql"));
}

export async function addAppointment(clinicId, appt) {
  if (!usingSupabase) {
    appt.id = "apt_" + Date.now();
    appt.status = "confirmed";
    db.appointments.push(appt);
    saveJSON();
    return appt;
  }
  const { data, error } = await supaAdmin.from("appointments")
    .insert({
      clinic_id: clinicId,
      phone: appt.phone, name: appt.name || null,
      service: appt.service || null,
      date: appt.date, time: appt.time,
    })
    .select("id, phone, name, service, date, time, status").single();
  if (error) {
    if (error.code === "23505") return null; // unique slot index — already booked
    throw new Error(error.message);
  }
  return data;
}

export async function updateAppointment(clinicId, id, patch) {
  if (!usingSupabase) {
    const appt = db.appointments.find(a => a.id === id);
    if (!appt) return null;
    Object.assign(appt, patch);
    saveJSON();
    return appt;
  }
  const { data, error } = await supaAdmin.from("appointments")
    .update(patch)
    .eq("clinic_id", clinicId).eq("id", id)
    .select("id, phone, name, service, date, time, status").maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

// ------------------------------------------------------------
// Patients (merged profiles + doctor's notes)
// ------------------------------------------------------------
export async function setPatientExtras(clinicId, phone, { notes, name, plan, intake } = {}) {
  if (!usingSupabase) {
    if (!db.patients) db.patients = {};
    if (!db.patients[phone]) db.patients[phone] = { notes: "" };
    if (notes !== undefined) db.patients[phone].notes = notes;
    if (plan !== undefined) db.patients[phone].plan = plan;
    if (intake !== undefined) db.patients[phone].intake = intake;
    if (name) {
      await upsertLead(clinicId, phone, { name });
      if (db.conversations[phone]) db.conversations[phone].name = name;
    }
    saveJSON();
    return;
  }
  const row = { clinic_id: clinicId, phone, updated_at: new Date().toISOString() };
  if (notes !== undefined) row.notes = notes;
  if (plan !== undefined) row.plan = plan;
  if (intake !== undefined) row.intake = intake;
  if (name) row.name = name;
  const { error } = await supaAdmin.from("patients").upsert(row, { onConflict: "clinic_id,phone" });
  if (error) throw new Error(error.message +
    (error.message.includes("intake") ? " — run migration-5-engagement.sql"
      : error.message.includes("plan") ? " — run migration-3-plans-whatsapp.sql" : ""));
  if (name) {
    await upsertLead(clinicId, phone, { name });
    await supaAdmin.from("conversations").update({ patient_name: name })
      .eq("clinic_id", clinicId).eq("phone", phone);
  }
}

export async function patientProfiles(clinicId) {
  const [leads, convos, appts, extras] = await Promise.all([
    listLeads(clinicId),
    listConversations(clinicId),
    listAppointments(clinicId),
    (async () => {
      if (!usingSupabase) return db.patients || {};
      const { data } = await supaAdmin.from("patients")
        .select("*").eq("clinic_id", clinicId);
      const map = {};
      for (const p of data || []) map[p.phone] = p;
      return map;
    })(),
  ]);

  const phones = new Set([
    ...leads.map(l => l.phone),
    ...convos.map(c => c.phone),
    ...appts.map(a => a.phone),
  ]);
  return [...phones].map(phone => {
    const lead = leads.find(l => l.phone === phone);
    const convo = convos.find(c => c.phone === phone);
    const visits = appts
      .filter(a => a.phone === phone)
      .sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
    const lastMsg = convo?.messages.at(-1)?.at;
    return {
      phone,
      name: extras[phone]?.name || lead?.name || (convo?.name !== phone ? convo?.name : null) || visits.find(v => v.name)?.name || null,
      stage: lead?.stage || "New",
      service: lead?.service || null,
      firstContact: lead?.at || convo?.messages[0]?.at || visits.at(-1)?.date || null,
      lastActivity: lastMsg || visits[0]?.date || lead?.at || null,
      messageCount: convo?.messages.length || 0,
      visits,
      notes: extras[phone]?.notes || "",
      plan: extras[phone]?.plan || null,
      intake: extras[phone]?.intake || null,
    };
  }).sort((a, b) => String(b.lastActivity).localeCompare(String(a.lastActivity)));
}

// ------------------------------------------------------------
// Broadcasts / campaigns (send history)
// ------------------------------------------------------------
export async function logBroadcast(clinicId, { segment, message, sent, failed }) {
  if (!usingSupabase) {
    const row = { id: "bc_" + Date.now(), segment, message, sent, failed, at: new Date().toISOString() };
    db.broadcasts.unshift(row);
    saveJSON();
    return row;
  }
  const { data, error } = await supaAdmin.from("broadcasts")
    .insert({ clinic_id: clinicId, segment, message, sent, failed })
    .select("id, segment, message, sent, failed, created_at").single();
  if (error) throw new Error(error.message + " — run migration-5-engagement.sql");
  return { ...data, at: data.created_at };
}

export async function listBroadcasts(clinicId) {
  if (!usingSupabase) return db.broadcasts;
  const { data, error } = await supaAdmin.from("broadcasts")
    .select("id, segment, message, sent, failed, created_at")
    .eq("clinic_id", clinicId).order("created_at", { ascending: false }).limit(50);
  if (error) return []; // table missing until migration-5 runs
  return (data || []).map(b => ({ ...b, at: b.created_at }));
}

// ------------------------------------------------------------
// Prescriptions (EMR-lite)
// ------------------------------------------------------------
export async function addPrescription(clinicId, rx) {
  if (!usingSupabase) {
    const row = { id: "rx_" + Date.now(), at: new Date().toISOString(), ...rx };
    db.prescriptions.unshift(row);
    saveJSON();
    return row;
  }
  const { data, error } = await supaAdmin.from("prescriptions")
    .insert({
      clinic_id: clinicId,
      phone: rx.phone, name: rx.name || null,
      appointment_id: rx.appointment_id || null,
      diagnosis: rx.diagnosis || null, medicines: rx.medicines || null,
      advice: rx.advice || null, follow_up: rx.follow_up || null,
    })
    .select("*").single();
  if (error) throw new Error(error.message + " — run migration-5-engagement.sql");
  return { ...data, at: data.created_at };
}

export async function listPrescriptions(clinicId, phone = null) {
  if (!usingSupabase) {
    return db.prescriptions.filter(r => !phone || r.phone === phone);
  }
  let q = supaAdmin.from("prescriptions").select("*").eq("clinic_id", clinicId);
  if (phone) q = q.eq("phone", phone);
  const { data, error } = await q.order("created_at", { ascending: false }).limit(100);
  if (error) return []; // table missing until migration-5 runs
  return (data || []).map(r => ({ ...r, at: r.created_at }));
}

// ------------------------------------------------------------
// WhatsApp connection (per clinic)
// ------------------------------------------------------------
export async function getWhatsAppSettings(clinicId) {
  if (!usingSupabase) {
    return {
      number: db.clinic.whatsapp_number || "",
      phoneNumberId: db.clinic.whatsapp_phone_number_id || "",
      hasToken: Boolean(db.clinic.whatsapp_token || process.env.WHATSAPP_TOKEN),
    };
  }
  const { data } = await supaAdmin.from("clinics")
    .select("whatsapp_number, whatsapp_phone_number_id, whatsapp_token")
    .eq("id", clinicId).single();
  return {
    number: data?.whatsapp_number || "",
    phoneNumberId: data?.whatsapp_phone_number_id || "",
    hasToken: Boolean(data?.whatsapp_token),
  };
}

export async function setWhatsAppSettings(clinicId, { number, phoneNumberId, token } = {}) {
  if (!usingSupabase) {
    if (number !== undefined) db.clinic.whatsapp_number = number;
    if (phoneNumberId !== undefined) db.clinic.whatsapp_phone_number_id = phoneNumberId;
    if (token) db.clinic.whatsapp_token = token;
    saveJSON();
    return;
  }
  const patch = {};
  if (number !== undefined) patch.whatsapp_number = number;
  if (phoneNumberId !== undefined) patch.whatsapp_phone_number_id = phoneNumberId;
  if (token) patch.whatsapp_token = token;
  if (!Object.keys(patch).length) return;
  const { error } = await supaAdmin.from("clinics").update(patch).eq("id", clinicId);
  if (error) throw new Error(error.message + " — run migration-3-plans-whatsapp.sql if columns are missing");
}

/** Sending credentials for a clinic: its own, or the .env fallback. */
export async function whatsappCreds(clinicId) {
  if (usingSupabase) {
    const { data } = await supaAdmin.from("clinics")
      .select("whatsapp_token, whatsapp_phone_number_id")
      .eq("id", clinicId).single();
    if (data?.whatsapp_token && data?.whatsapp_phone_number_id) {
      return { token: data.whatsapp_token, phoneId: data.whatsapp_phone_number_id };
    }
  }
  return { token: process.env.WHATSAPP_TOKEN, phoneId: process.env.WHATSAPP_PHONE_NUMBER_ID };
}

// ------------------------------------------------------------
// Founder stats (platform-wide — founder accounts only)
// ------------------------------------------------------------
// One user = one clinic: the console shows a single "doctors" list,
// each row a user merged with their clinic and its activity.
export async function founderStats() {
  if (!usingSupabase) {
    return {
      totals: { doctors: 1, connected: 0, leads: db.leads.length, appointments: db.appointments.length },
      doctors: [{
        email: process.env.ADMIN_EMAIL || "local admin",
        name: db.clinic.doctor, specialty: db.clinic.speciality,
        created_at: null, last_sign_in_at: null, confirmed: true,
        clinic: {
          id: LOCAL_CLINIC_ID, name: db.clinic.name,
          whatsapp: { number: db.clinic.whatsapp_number || "", phoneNumberId: db.clinic.whatsapp_phone_number_id || "", hasToken: Boolean(db.clinic.whatsapp_token) },
          leads: db.leads.length, appointments: db.appointments.length,
          conversations: Object.keys(db.conversations).length,
        },
      }],
      warning: "local JSON mode — connect Supabase for real platform stats",
    };
  }

  let users = [], warning = null;
  try {
    const { data, error } = await supaAdmin.auth.admin.listUsers({ perPage: 1000 });
    if (error) throw new Error(error.message || "auth admin error");
    users = data.users;
  } catch (e) {
    warning = "could not list users (" + e.message + ") — run fix-users-2.sql in the SQL editor";
  }

  let { data: clinicRows, error: clinicErr } = await supaAdmin.from("clinics")
    .select("id, name, owner_id, created_at, whatsapp_number, whatsapp_phone_number_id, whatsapp_token");
  if (clinicErr) { // whatsapp columns missing until migration-3 runs
    ({ data: clinicRows } = await supaAdmin.from("clinics")
      .select("id, name, owner_id, created_at, whatsapp_phone_number_id"));
  }
  clinicRows = clinicRows || [];

  const clinicActivity = async (c) => {
    const count = async (table) => {
      const { count: n } = await supaAdmin.from(table)
        .select("*", { count: "exact", head: true }).eq("clinic_id", c.id);
      return n || 0;
    };
    return {
      id: c.id, name: c.name,
      whatsapp: {
        number: c.whatsapp_number || "",
        phoneNumberId: c.whatsapp_phone_number_id || "",
        hasToken: Boolean(c.whatsapp_token),
      },
      leads: await count("leads"),
      appointments: await count("appointments"),
      conversations: await count("conversations"),
    };
  };

  const doctors = [];
  for (const u of users) {
    // their clinic = most active of any owned (there should be exactly one)
    const owned = clinicRows.filter(c => c.owner_id === u.id);
    let clinic = null;
    if (owned.length) {
      const withActivity = await Promise.all(owned.map(clinicActivity));
      withActivity.sort((a, b) =>
        (b.leads + b.appointments + b.conversations) - (a.leads + a.appointments + a.conversations));
      clinic = withActivity[0];
      if (owned.length > 1) {
        warning = (warning ? warning + " · " : "") +
          `${u.email} has ${owned.length} clinics — run cleanup-duplicate-clinics.sql`;
      }
    }
    doctors.push({
      email: u.email,
      name: u.user_metadata?.full_name || null,
      specialty: u.user_metadata?.specialty || null,
      created_at: u.created_at,
      last_sign_in_at: u.last_sign_in_at,
      confirmed: Boolean(u.email_confirmed_at),
      clinic,
    });
  }

  return {
    totals: {
      doctors: doctors.length || null,
      connected: doctors.filter(d => d.clinic?.whatsapp.hasToken && d.clinic?.whatsapp.phoneNumberId).length,
      leads: doctors.reduce((s, d) => s + (d.clinic?.leads || 0), 0),
      appointments: doctors.reduce((s, d) => s + (d.clinic?.appointments || 0), 0),
    },
    doctors,
    warning,
  };
}

/** The signed-in user behind a token (email etc.) — for founder checks. */
export async function userFromToken(token) {
  if (!usingSupabase || !token) return null;
  const { data, error } = await supaAdmin.auth.getUser(token);
  return error ? null : data.user;
}
