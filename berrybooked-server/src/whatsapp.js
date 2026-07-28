// ============================================================
// whatsapp.js — Meta WhatsApp Cloud API adapter
// Activates automatically once WHATSAPP_TOKEN is set in .env
// ============================================================
import { handleMessage } from "./bot.js";
import { defaultClinicId, usingSupabase, supaAdmin, whatsappCreds } from "./store.js";

// Which clinic does an incoming WhatsApp message belong to?
// Matched by the receiving number's phone_number_id (each clinic
// connects its own WhatsApp number); falls back to the first clinic.
async function clinicForPhoneNumberId(phoneNumberId) {
  if (usingSupabase && phoneNumberId) {
    const { data } = await supaAdmin.from("clinics")
      .select("id").eq("whatsapp_phone_number_id", phoneNumberId).limit(1);
    if (data?.length) return data[0].id;
  }
  return defaultClinicId();
}

export function mountWhatsApp(app) {
  // Webhook verification (Meta calls this once when you set the webhook URL)
  app.get("/webhook", (req, res) => {
    const mode = req.query["hub.mode"];
    const token = req.query["hub.verify_token"];
    const challenge = req.query["hub.challenge"];
    if (mode === "subscribe" && token === process.env.WHATSAPP_VERIFY_TOKEN) {
      return res.status(200).send(challenge);
    }
    res.sendStatus(403);
  });

  // Incoming messages
  app.post("/webhook", async (req, res) => {
    res.sendStatus(200); // ack immediately — Meta retries otherwise
    try {
      const change = req.body?.entry?.[0]?.changes?.[0]?.value;
      const msg = change?.messages?.[0];
      if (!msg) return;

      // Accept typed text AND button taps (both arrive as messages)
      let text = null;
      if (msg.type === "text") text = msg.text?.body;
      else if (msg.type === "interactive") {
        text = msg.interactive?.button_reply?.title || msg.interactive?.list_reply?.title;
      } else if (msg.type === "button") text = msg.button?.text;
      if (!text) return;

      const from = msg.from; // patient's phone
      console.log(`WhatsApp from ${from}: ${text}`);

      const clinicId = await clinicForPhoneNumberId(change?.metadata?.phone_number_id);
      if (!clinicId) return;
      const reply = await handleMessage(clinicId, from, text);
      if (reply.text) {
        await sendWhatsApp(from, reply.text, await whatsappCreds(clinicId), reply.buttons);
      }
    } catch (e) {
      console.error("Webhook error:", e);
    }
  });
}

export async function sendWhatsApp(to, text, creds = {}, buttons = []) {
  const token = creds.token || process.env.WHATSAPP_TOKEN;
  const phoneId = creds.phoneId || process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!token || !phoneId) {
    console.log("(WhatsApp not configured — reply would be:)", text);
    return;
  }

  // Up to 3 quick-reply buttons render natively on WhatsApp
  const payload = buttons?.length
    ? {
        messaging_product: "whatsapp", to, type: "interactive",
        interactive: {
          type: "button",
          body: { text: text.slice(0, 1024) },
          action: {
            buttons: buttons.slice(0, 3).map(b => ({
              type: "reply",
              reply: { id: String(b.id).slice(0, 256), title: String(b.title).slice(0, 20) },
            })),
          },
        },
      }
    : { messaging_product: "whatsapp", to, type: "text", text: { body: text } };

  const res = await fetch(`https://graph.facebook.com/v20.0/${phoneId}/messages`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) console.error("WhatsApp send failed:", await res.text());
}
