"use client";

import { Capacitor } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";

/**
 * Client-side helpers for iOS push notifications.
 *
 * Everything here is a no-op on the website and on older App Store builds
 * that don't include the push plugin, so it is safe to ship before the new
 * iOS version is live.
 */

const TOKEN_KEY = "royal_push_token";
const ASK_READY_KEY = "royal_push_ask_ready";
const SNOOZE_KEY = "royal_push_ask_snoozed_until";
const SNOOZE_DAYS = 7;
export const PUSH_ASK_EVENT = "royal:push-ask-ready";

export function isPushSupported(): boolean {
  try {
    return (
      Capacitor.isNativePlatform() &&
      Capacitor.getPlatform() === "ios" &&
      Capacitor.isPluginAvailable("PushNotifications")
    );
  } catch {
    return false;
  }
}

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // storage unavailable — fine
  }
}

export function rememberToken(token: string) {
  write(TOKEN_KEY, token);
}

/** Call after someone's first successful log so we can ask at a good moment. */
export function markReadyToAskForPush() {
  if (!isPushSupported()) return;
  write(ASK_READY_KEY, "1");
  window.dispatchEvent(new Event(PUSH_ASK_EVENT));
}

export function snoozePushAsk() {
  write(SNOOZE_KEY, String(Date.now() + SNOOZE_DAYS * 24 * 60 * 60 * 1000));
}

/** Should we show our own "turn on notifications?" sheet right now? */
export async function shouldAskForPush(): Promise<boolean> {
  if (!isPushSupported()) return false;
  if (read(ASK_READY_KEY) !== "1") return false;
  const snoozedUntil = Number(read(SNOOZE_KEY) ?? 0);
  if (snoozedUntil > Date.now()) return false;
  try {
    const { receive } = await PushNotifications.checkPermissions();
    // Only ask if iOS hasn't asked yet — iOS shows its own prompt just once.
    return receive === "prompt" || receive === "prompt-with-rationale";
  } catch {
    return false;
  }
}

/** Show the iOS permission prompt; registers the phone if allowed. */
export async function requestPushPermission(): Promise<boolean> {
  if (!isPushSupported()) return false;
  try {
    const { receive } = await PushNotifications.requestPermissions();
    write(ASK_READY_KEY, null);
    if (receive !== "granted") return false;
    await PushNotifications.register();
    return true;
  } catch {
    return false;
  }
}

/** If notifications are already allowed, refresh this phone's registration. */
export async function registerIfAllowed(): Promise<void> {
  if (!isPushSupported()) return;
  try {
    const { receive } = await PushNotifications.checkPermissions();
    if (receive === "granted") await PushNotifications.register();
  } catch {
    // ignore
  }
}

/**
 * Before signing out, tell the server to stop sending this account's
 * notifications to this phone. Never throws and never waits more than 2s.
 */
export async function forgetThisPhone(): Promise<void> {
  const token = read(TOKEN_KEY);
  if (!token) return;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000);
    await fetch("/api/push/devices", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
      signal: controller.signal,
    });
    clearTimeout(timer);
  } catch {
    // best effort
  }
  write(TOKEN_KEY, null);
}
