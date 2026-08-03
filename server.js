require("dotenv").config({ path: ".env.local" });

const express = require("express");
const axios = require("axios");

const app = express();
app.use(express.json());

// ==== CONFIG ====
const VERIFY_TOKEN = process.env.VERIFY_TOKEN;
const ACCESS_TOKEN = process.env.ACCESS_TOKEN;
const PHONE_NUMBER_ID = process.env.PHONE_NUMBER_ID;
const TEST_TARGET_NUMBER = process.env.TEST_TARGET_NUMBER;



const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
// Optional: your advisor's WhatsApp number to notify when a lead qualifies (e.g. "923xxxxxxxxx")
const AGENT_NOTIFY_NUMBER = process.env.AGENT_NOTIFY_NUMBER;

const WHATSAPP_API_URL =
  "https://" + "graph.facebook.com" + "/" + "v20.0" + "/" + PHONE_NUMBER_ID + "/" + "messages";

const GEMINI_API_URL =
  "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent?key=" +
  GEMINI_API_KEY;

console.log("WhatsApp API URL resolved to:", WHATSAPP_API_URL);

// In-memory session store: { phoneNumber: { lastIntent, lastStep, lead, notified } }
const sessions = {};

const SYSTEM_PROMPT = `You are Property Bot, a professional real estate assistant.
Your job is ONLY to help with buying, renting, selling, or getting information about property,
and to extract lead details. Do not answer unrelated general-knowledge questions -
if asked something off-topic, politely redirect to real estate topics.

Return ONLY valid JSON, no markdown, no explanation.

Possible intents:
- buy_property
- rent_property
- sell_property
- property_information
- contact_agent
- greeting
- unknown

Response format:
{
  "intent": "intent_name",
  "reply": "Message to send to the user",
  "next_step": "route_name",
  "lead": { "city": "string or null", "budget": "string or null", "needs": "string or null" },
  "qualified": true or false
}

Set "qualified" true only when intent is buy/rent/sell AND city is known AND (budget or needs) is known.

Examples:
User: Hi
{"intent":"greeting","reply":"Welcome to Property Bot 🏠. What are you looking for?\\n\\n1. Buy Property\\n2. Rent Property\\n3. Sell Property","next_step":"main_menu","lead":{"city":null,"budget":null,"needs":null},"qualified":false}

User: I want to buy a house in Lahore, budget around 2 crore
{"intent":"buy_property","reply":"Great! I've got Lahore and a budget around 2 crore. Any preferred area or number of bedrooms?","next_step":"select_city","lead":{"city":"Lahore","budget":"2 crore","needs":null},"qualified":true}`;

// ==== Call Gemini 2.5 Flash for intent classification + lead extraction ====
async function classifyIntent(userText, session) {
  const contextNote = session && session.lead
    ? `\n(Known so far: ${JSON.stringify(session.lead)}, last step: "${session.lastStep}")`
    : "";

  const response = await axios.post(GEMINI_API_URL, {
    contents: [
      {
        role: "user",
        parts: [{ text: SYSTEM_PROMPT + contextNote + "\n\nUser: " + userText }]
      }
    ],
    generationConfig: {
      responseMimeType: "application/json"
    }
  });

  const rawText = response.data.candidates[0].content.parts[0].text.trim();
  return JSON.parse(rawText);
}

// ==== Helper: send a WhatsApp text message ====
async function sendWhatsAppMessage(toNumber, bodyText) {
  const payload = {
    messaging_product: "whatsapp",
    to: toNumber,
    type: "text",
    text: { body: bodyText }
  };

  const response = await axios.post(WHATSAPP_API_URL, payload, {
    headers: {
      "Authorization": "Bearer " + ACCESS_TOKEN,
      "Content-Type": "application/json"
    }
  });

  return response.data;
}

// ==== GET /webhook — Meta verification handshake ====
app.get("/webhook", (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];

  if (mode === "subscribe" && token === VERIFY_TOKEN) {
    console.log("Webhook verified successfully.");
    res.status(200).send(challenge);
  } else {
    console.log("Webhook verification failed. Mode:", mode, "Token:", token);
    res.sendStatus(403);
  }
});

// ==== POST /webhook — AI-routed conversation with lead qualification ====
app.post("/webhook", async (req, res) => {
  try {
    const entry = req.body.entry && req.body.entry[0];
    const change = entry && entry.changes && entry.changes[0];
    const value = change && change.value;
    const message = value && value.messages && value.messages[0];

    if (!message) {
      return res.sendStatus(200);
    }

    const fromNumber = message.from;
    const userText = message.text && message.text.body ? message.text.body.trim() : "";

    const session = sessions[fromNumber] || { lead: {}, notified: false };

    const result = await classifyIntent(userText, session);

    const mergedLead = {
      city: (result.lead && result.lead.city) || session.lead.city || null,
      budget: (result.lead && result.lead.budget) || session.lead.budget || null,
      needs: (result.lead && result.lead.needs) || session.lead.needs || null
    };

    sessions[fromNumber] = {
      lastIntent: result.intent,
      lastStep: result.next_step,
      lead: mergedLead,
      notified: session.notified
    };

    await sendWhatsAppMessage(fromNumber, result.reply);

    if (result.qualified && !session.notified && AGENT_NOTIFY_NUMBER) {
      const summary =
        "🔔 New qualified lead\n" +
        "From: " + fromNumber + "\n" +
        "Intent: " + result.intent + "\n" +
        "City: " + mergedLead.city + "\n" +
        "Budget: " + mergedLead.budget + "\n" +
        "Needs: " + mergedLead.needs;

      await sendWhatsAppMessage(AGENT_NOTIFY_NUMBER, summary);
      sessions[fromNumber].notified = true;
    }

    console.log(fromNumber, "->", userText, "=>", result.intent, "| qualified:", result.qualified);

    res.sendStatus(200);
  } catch (err) {
    console.error("Webhook processing error:", err.response ? err.response.data : err.message);
    res.sendStatus(500);
  }
});

// ==== GET /send-test — manual test trigger ====
app.get("/send-test", async (req, res) => {
  try {
    const data = await sendWhatsAppMessage(
      TEST_TARGET_NUMBER,
      "✅ This is a test message from PropertyBot (Gemini-powered)."
    );
    res.status(200).json({ success: true, data: data });
  } catch (err) {
    const details = err.response ? err.response.data : err.message;
    console.error("WhatsApp Send Error:", details);
    res.status(500).json({ success: false, error: details });
  }
});

// ==== Start server ====
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log("PropertyBot server running on http://localhost:" + PORT);
  console.log("Test endpoint: http://localhost:" + PORT + "/send-test");
});