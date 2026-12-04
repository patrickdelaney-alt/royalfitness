import { prisma } from "@/lib/prisma";
import { isPushConfigured, sendApns, type ApnsMessage } from "@/lib/apns";

/**
 * Push notifications for Royal.
 *
 * Only three in-app events also go to the phone: comments, follows (and
 * follow requests), and royalties. Likes stay in-app only so people don't
 * get notification fatigue and switch push off.
 *
 * All copy lives here. Brand voice: confident, minimal, no exclamation marks.
 */

export type PushEvent =
  | { type: "COMMENT"; recipientId: string; actorId: string; postId: string; commentText: string }
  | { type: "FOLLOW"; recipientId: string; actorId: string }
  | { type: "FOLLOW_REQUEST"; recipientId: string; actorId: string }
  | { type: "REFERRAL_PURCHASE"; recipientId: string; body: string };

function truncate(text: string, max: number) {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

async function messageFor(event: PushEvent): Promise<ApnsMessage | null> {
  if (event.type === "REFERRAL_PURCHASE") {
    return { title: "Royalties", body: event.body, url: "/notifications" };
  }

  const actor = await prisma.user.findUnique({
    where: { id: event.actorId },
    select: { username: true },
  });
  if (!actor) return null;
  const name = actor.username;

  switch (event.type) {
    case "COMMENT":
      return {
        title: `${name} commented`,
        body: `“${truncate(event.commentText, 140)}”`,
        url: `/posts/${event.postId}`,
      };
    case "FOLLOW":
      return { body: `${name} started following you.`, url: `/profile/${name}` };
    case "FOLLOW_REQUEST":
      return { body: `${name} asked to follow you.`, url: "/notifications" };
  }
}

/** Send a message to every phone a user has registered. Never throws. */
export async function sendToUser(userId: string, message: ApnsMessage) {
  if (!isPushConfigured()) return 0;
  const devices = await prisma.pushDevice.findMany({
    where: { userId },
    select: { id: true, token: true },
  });
  let sent = 0;
  for (const device of devices) {
    const result = await sendApns(device.token, message);
    if (result === "sent") sent++;
    if (result === "invalid-token") {
      // App was deleted or the token rotated — forget this phone.
      await prisma.pushDevice.delete({ where: { id: device.id } }).catch(() => {});
    }
  }
  return sent;
}

/**
 * Fire a push for an in-app notification event. Call it inside
 * `after(...)` so it never slows down or breaks the original request.
 */
export async function pushForEvent(event: PushEvent): Promise<void> {
  try {
    if (!isPushConfigured()) return;
    const message = await messageFor(event);
    if (message) await sendToUser(event.recipientId, message);
  } catch (err) {
    console.error(`[push] ${event.type} push failed`, err);
  }
}

// ─── Win-back reminder ───────────────────────────────────────────────────────

/** Nudge people who haven't opened Royal for this many days… */
export const WINBACK_AFTER_DAYS = 7;
/** …at most once per this many days… */
export const WINBACK_REPEAT_DAYS = 14;
/** …and stop entirely once they've been gone this long. */
export const WINBACK_GIVE_UP_DAYS = 90;

/** One of these is picked per send, varying by phone and by day. */
export const WINBACK_MESSAGES: readonly string[] = [
  "It’s been a minute. One log puts you back on the board.",
  "Your feed moved on without you. Come see what everyone’s been up to.",
  "Quiet week? Today’s session counts. Log it.",
];

export function winbackMessageFor(seed: string): string {
  let hash = 0;
  for (const ch of seed) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return WINBACK_MESSAGES[hash % WINBACK_MESSAGES.length];
}

/**
 * Find phones that haven't opened the app in a while and send one gentle
 * reminder. Returns how many reminders were sent. Never throws.
 */
export async function sendWinbackReminders(now = new Date()): Promise<number> {
  if (!isPushConfigured()) return 0;
  const day = 24 * 60 * 60 * 1000;
  const inactiveSince = new Date(now.getTime() - WINBACK_AFTER_DAYS * day);
  const giveUpBefore = new Date(now.getTime() - WINBACK_GIVE_UP_DAYS * day);
  const repeatBefore = new Date(now.getTime() - WINBACK_REPEAT_DAYS * day);

  const devices = await prisma.pushDevice.findMany({
    where: {
      lastSeenAt: { lt: inactiveSince, gte: giveUpBefore },
      OR: [{ lastWinbackAt: null }, { lastWinbackAt: { lt: repeatBefore } }],
    },
    select: { id: true, token: true, userId: true },
    take: 500,
  });

  // A person with two phones that both went quiet still gets one reminder
  // per phone, but skip anyone who is active on another phone.
  const userIds = [...new Set(devices.map((d) => d.userId))];
  const activeElsewhere = new Set(
    (
      await prisma.pushDevice.findMany({
        where: { userId: { in: userIds }, lastSeenAt: { gte: inactiveSince } },
        select: { userId: true },
      })
    ).map((d) => d.userId)
  );

  let sent = 0;
  for (const device of devices) {
    if (activeElsewhere.has(device.userId)) continue;
    const body = winbackMessageFor(`${device.id}:${now.toISOString().slice(0, 10)}`);
    const result = await sendApns(device.token, { body, url: "/feed" });
    if (result === "sent") {
      sent++;
      await prisma.pushDevice
        .update({ where: { id: device.id }, data: { lastWinbackAt: now } })
        .catch(() => {});
    } else if (result === "invalid-token") {
      await prisma.pushDevice.delete({ where: { id: device.id } }).catch(() => {});
    }
  }
  return sent;
}
