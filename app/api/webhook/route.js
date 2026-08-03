import { NextResponse } from "next/server";
import { classifyIntent, sendWhatsAppMessage, sessions } from "../../../lib/bot";

const VERIFY_TOKEN = process.env.VERIFY_TOKEN;
const AGENT_NOTIFY_NUMBER = process.env.AGENT_NOTIFY_NUMBER;

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const mode = searchParams.get("hub.mode");
  const token = searchParams.get("hub.verify_token");
  const challenge = searchParams.get("hub.challenge");

  if (mode === "subscribe" && token === VERIFY_TOKEN) {
    return new NextResponse(challenge, { status: 200 });
  }

  return new NextResponse(null, { status: 403 });
}

export async function POST(request) {
  try {
    const body = await request.json();

    const entry = body.entry && body.entry[0];
    const change = entry && entry.changes && entry.changes[0];
    const value = change && change.value;
    const message = value && value.messages && value.messages[0];

    if (!message) {
      return new NextResponse(null, { status: 200 });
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

    return new NextResponse(null, { status: 200 });
  } catch (err) {
    console.error("Webhook processing error:", err.response ? err.response.data : err.message);
    return new NextResponse(null, { status: 500 });
  }
}