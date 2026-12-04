import { NextRequest, NextResponse } from "next/server";
import { sendWinbackReminders } from "@/lib/push-notify";

// GET /api/cron/winback — Daily "come back to Royal" reminder.
//
// Triggered by Vercel Cron (see vercel.json). Vercel sends
// `Authorization: Bearer <CRON_SECRET>` automatically when the CRON_SECRET
// environment variable is set; without it, this route refuses to run.
// Does nothing until push notifications are configured (APNS_* variables).
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const sent = await sendWinbackReminders();
    return NextResponse.json({ ok: true, sent });
  } catch (error) {
    console.error("GET /api/cron/winback error:", error);
    return NextResponse.json({ error: "Win-back run failed" }, { status: 500 });
  }
}
