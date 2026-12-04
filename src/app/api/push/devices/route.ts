import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { safeAuth } from "@/lib/safe-auth";
import { prisma } from "@/lib/prisma";

// APNs device tokens are 64+ hex characters.
const bodySchema = z.object({
  token: z.string().trim().regex(/^[0-9a-fA-F]{64,200}$/, "Invalid device token"),
});

// POST /api/push/devices — Save (or refresh) this phone's push token.
// The app calls this on every launch once notifications are allowed, which
// also records "last seen" for the win-back reminder.
export async function POST(req: NextRequest) {
  const session = await safeAuth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid device token" }, { status: 400 });
  }

  try {
    const now = new Date();
    // Upsert by token: if someone signs into a different account on the same
    // phone, the phone moves to the new account.
    await prisma.pushDevice.upsert({
      where: { token: parsed.data.token },
      create: { token: parsed.data.token, userId: session.user.id, lastSeenAt: now },
      update: { userId: session.user.id, lastSeenAt: now },
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("POST /api/push/devices error:", error);
    return NextResponse.json({ error: "Failed to save device" }, { status: 500 });
  }
}

// DELETE /api/push/devices — Forget this phone (called on sign-out) so a
// signed-out phone stops receiving notifications for this account.
export async function DELETE(req: NextRequest) {
  const session = await safeAuth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid device token" }, { status: 400 });
  }

  try {
    await prisma.pushDevice.deleteMany({
      where: { token: parsed.data.token, userId: session.user.id },
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("DELETE /api/push/devices error:", error);
    return NextResponse.json({ error: "Failed to remove device" }, { status: 500 });
  }
}
