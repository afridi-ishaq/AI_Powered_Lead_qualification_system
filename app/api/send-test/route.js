import { NextResponse } from "next/server";
import { sendWhatsAppMessage } from "../../../lib/bot";

const TEST_TARGET_NUMBER = process.env.TEST_TARGET_NUMBER || "923040944242"; // Replace with your test number


export async function GET() {
  try {
    const data = await sendWhatsAppMessage(
      TEST_TARGET_NUMBER,
      "✅ This is a test message from PropertyBot (Next.js + Gemini)."
    );
    return NextResponse.json({ success: true, data });
  } catch (err) {
    const details = err.response ? err.response.data : err.message;
    console.error("WhatsApp Send Error:", details);
    return NextResponse.json({ success: false, error: details }, { status: 500 });
  }
}