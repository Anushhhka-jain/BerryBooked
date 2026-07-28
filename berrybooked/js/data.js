// ============================================================
// BerryBooked mock data — replace with real API calls later
// (WhatsApp Business API + Google Sheets + Calendar sync)
// ============================================================

const CLINIC = {
  name: "Kulkarni Physio Care",
  owner: "Dr. Meera Kulkarni",
  ownerShort: "Dr. Meera",
  initials: "MK",
  city: "Mumbai",
  whatsapp: "+91 98200 44210",
};

const TEAM = [
  { name: "Dr. Meera Kulkarni", role: "Senior Physiotherapist", initials: "MK" },
  { name: "Dr. Rohan Shetty", role: "Sports Injury Specialist", initials: "RS" },
  { name: "Anita Pawar", role: "Front Desk (human backup)", initials: "AP" },
];

const APPOINTMENTS = [
  { time: "10:00", patient: "Sunil Deshmukh", service: "Back pain — session 4 of 8", status: "confirmed", day: "today" },
  { time: "11:30", patient: "Priya Nair", service: "Post-surgery knee rehab — session 2 of 12", status: "confirmed", day: "today" },
  { time: "13:00", patient: "Aarav Mehta", service: "New patient consultation", status: "new", day: "today" },
  { time: "16:00", patient: "Farida Khan", service: "Frozen shoulder — session 7 of 10", status: "reminder-sent", day: "today" },
  { time: "17:30", patient: "Vikram Joshi", service: "Sports injury assessment", status: "confirmed", day: "today" },
  { time: "10:30", patient: "Neha Kulkarni", service: "Posture correction — session 3 of 6", status: "confirmed", day: "tomorrow" },
  { time: "12:00", patient: "Rajesh Iyer", service: "Sciatica — session 1 of 8", status: "new", day: "tomorrow" },
  { time: "15:00", patient: "Sana Shaikh", service: "New patient consultation", status: "pending", day: "tomorrow" },
];

const LEADS = [
  { name: "Aarav Mehta", phone: "+91 98XX XX1042", service: "Back pain consultation", source: "Google Maps", stage: "Booked", when: "Today, 9:12 AM" },
  { name: "Sana Shaikh", phone: "+91 99XX XX7781", service: "Knee pain enquiry", source: "Website", stage: "Booked", when: "Today, 8:47 AM" },
  { name: "Kabir Malhotra", phone: "+91 97XX XX3310", service: "Asked about pricing", source: "Instagram", stage: "Follow-up", when: "Yesterday, 10:05 PM" },
  { name: "Ritika Sharma", phone: "+91 96XX XX9924", service: "Home visit availability", source: "Google Search", stage: "Follow-up", when: "Yesterday, 8:31 PM" },
  { name: "Rajesh Iyer", phone: "+91 98XX XX5567", service: "Sciatica treatment", source: "Google Maps", stage: "Booked", when: "Yesterday, 6:20 PM" },
  { name: "Deepa Menon", phone: "+91 95XX XX2218", service: "Asked about timings", source: "Website", stage: "New", when: "Yesterday, 5:44 PM" },
  { name: "Arjun Patil", phone: "+91 91XX XX8843", service: "Sports physio enquiry", source: "Instagram", stage: "Lost", when: "2 days ago" },
  { name: "Farhan Ansari", phone: "+91 90XX XX6690", service: "Neck stiffness", source: "Google Search", stage: "Booked", when: "2 days ago" },
];

const CONVERSATIONS = [
  {
    id: "aarav",
    name: "Aarav Mehta",
    initials: "AM",
    last: "Perfect, see you at 1 PM 👍",
    time: "9:14 AM",
    tag: "Booked",
    messages: [
      { from: "patient", text: "Hi, I found you on Google Maps. Do you treat lower back pain?", at: "9:12 AM" },
      { from: "ai", text: "Hello! Yes — Kulkarni Physio Care specialises in back pain treatment. Dr. Meera has 12+ years of experience. Would you like to book a first consultation? It's ₹600 and takes about 40 minutes.", at: "9:12 AM" },
      { from: "patient", text: "Yes. Anything available today?", at: "9:13 AM" },
      { from: "ai", text: "We have 1:00 PM and 5:30 PM open today. Which works better for you?", at: "9:13 AM" },
      { from: "patient", text: "1 PM works", at: "9:13 AM" },
      { from: "ai", text: "Done! ✅ You're booked for today, 1:00 PM with Dr. Meera. Address: Shop 4, Sunshine Plaza, Andheri West. Please arrive 5 minutes early and wear comfortable clothing. Can I get your full name for our records?", at: "9:13 AM" },
      { from: "patient", text: "Aarav Mehta", at: "9:14 AM" },
      { from: "ai", text: "Thanks Aarav! Your appointment is confirmed. You'll get a reminder 2 hours before. See you soon! 😊", at: "9:14 AM" },
      { from: "patient", text: "Perfect, see you at 1 PM 👍", at: "9:14 AM" },
    ],
  },
  {
    id: "kabir",
    name: "Kabir Malhotra",
    initials: "KM",
    last: "AI scheduled a follow-up for 11 AM",
    time: "10:05 PM",
    tag: "Follow-up",
    messages: [
      { from: "patient", text: "How much do you charge per session?", at: "10:02 PM" },
      { from: "ai", text: "Hi! A first consultation is ₹600. Follow-up sessions are ₹500 each, or ₹3,600 for an 8-session package (saves ₹400). What issue are you looking to treat?", at: "10:02 PM" },
      { from: "patient", text: "Shoulder pain from gym. Will think and get back", at: "10:05 PM" },
      { from: "ai", text: "No problem, Kabir! Gym-related shoulder pain usually responds well within 4–6 sessions. I'll check in with you tomorrow morning — and if you'd like, I can hold an evening slot for you meanwhile. 💪", at: "10:05 PM" },
    ],
  },
  {
    id: "farida",
    name: "Farida Khan",
    initials: "FK",
    last: "Reminder sent · session 7 of 10",
    time: "8:00 AM",
    tag: "Reminder",
    messages: [
      { from: "ai", text: "Good morning Farida! Reminder: your frozen shoulder session (7 of 10) is today at 4:00 PM with Dr. Meera. Reply YES to confirm or RESCHEDULE if you need a different time.", at: "8:00 AM" },
      { from: "patient", text: "YES", at: "8:22 AM" },
      { from: "ai", text: "Confirmed! See you at 4 PM. 🙌", at: "8:22 AM" },
    ],
  },
  {
    id: "ritika",
    name: "Ritika Sharma",
    initials: "RS",
    last: "Asked about home visits",
    time: "8:31 PM",
    tag: "Follow-up",
    messages: [
      { from: "patient", text: "Do you do home visits? My mother can't travel, she's recovering from hip surgery", at: "8:29 PM" },
      { from: "ai", text: "Hi Ritika, yes — Dr. Rohan does home visits for post-surgery rehab in Andheri, Juhu and Versova. Home sessions are ₹900 each. Which area are you in?", at: "8:29 PM" },
      { from: "patient", text: "Juhu. Will discuss with family and confirm", at: "8:31 PM" },
      { from: "ai", text: "Of course! Post-hip-surgery physio works best when started early, so I'll follow up tomorrow. Wishing your mother a smooth recovery. 🌸", at: "8:31 PM" },
    ],
  },
];

// Last 7 days — bookings vs auto-captured leads (for the dashboard chart)
const WEEK = [
  { day: "Mon", bookings: 3, leads: 5 },
  { day: "Tue", bookings: 5, leads: 6 },
  { day: "Wed", bookings: 4, leads: 7 },
  { day: "Thu", bookings: 6, leads: 8 },
  { day: "Fri", bookings: 8, leads: 9 },
  { day: "Sat", bookings: 7, leads: 6 },
  { day: "Sun", bookings: 2, leads: 3 },
];

const STATS = {
  leadsThisWeek: 34,
  bookedThisWeek: 21,
  afterHoursCaptured: 13,
  noShowsSaved: 6,
  responseRate: 98,
  slotsFilled: 76,
  rating: 92,
};
