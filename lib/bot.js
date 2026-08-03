import axios from "axios";

const PHONE_NUMBER_ID = process.env.PHONE_NUMBER_ID;
const ACCESS_TOKEN = process.env.WHATSAPP_TOKEN;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;

const WHATSAPP_API_URL =
  "https://" + "graph.facebook.com" + "/" + "v20.0" + "/" + PHONE_NUMBER_ID + "/" + "messages";

const GEMINI_API_URL =
  "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent";

export const SYSTEM_PROMPT = `You are Property Bot, a professional real estate assistant.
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

// ==== Call Gemini for intent classification + lead extraction ====
export async function classifyIntent(userText, session) {
  const contextNote = session && session.lead
    ? `\n(Known so far: ${JSON.stringify(session.lead)}, last step: "${session.lastStep}")`
    : "";

  const response = await axios.post(
    GEMINI_API_URL,
    {
      contents: [
        {
          role: "user",
          parts: [{ text: SYSTEM_PROMPT + contextNote + "\n\nUser: " + userText }]
        }
      ],
      generationConfig: {
        responseMimeType: "application/json"
      }
    },
    {
      headers: {
        "Content-Type": "application/json",
        "X-goog-api-key": GEMINI_API_KEY
      }
    }
  );

  const rawText = response.data.candidates[0].content.parts[0].text.trim();
  return JSON.parse(rawText);
}

// ==== Send a WhatsApp text message ====
export async function sendWhatsAppMessage(toNumber, bodyText) {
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

// In-memory session store. Resets on cold starts / redeploys — fine for
// testing, swap for Upstash Redis or a DB before real production traffic.
export const sessions = globalThis.__propertybot_sessions || (globalThis.__propertybot_sessions = {});