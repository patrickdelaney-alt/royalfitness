"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { PushNotifications } from "@capacitor/push-notifications";
import { ModalSheet, ModalSheetBody } from "@/components/layout/modal-sheet";
import { BottomCtaBar } from "@/components/layout/bottom-cta";
import {
  PUSH_ASK_EVENT,
  isPushSupported,
  registerIfAllowed,
  rememberToken,
  requestPushPermission,
  shouldAskForPush,
  snoozePushAsk,
} from "@/lib/push-client";

/**
 * Mounted once in the signed-in layout. On iOS app builds that include push:
 *  - re-registers the phone on launch (keeps the token fresh and records
 *    "last seen" for the win-back reminder),
 *  - opens the right screen when a notification is tapped,
 *  - after someone's first log, asks — in Royal's voice — whether they want
 *    notifications, before iOS shows its one-time system prompt.
 * Renders nothing on the website or older app builds.
 */
export default function PushManager() {
  const router = useRouter();
  const [showAsk, setShowAsk] = useState(false);

  useEffect(() => {
    if (!isPushSupported()) return;

    const listeners = [
      PushNotifications.addListener("registration", ({ value }) => {
        rememberToken(value);
        void fetch("/api/push/devices", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token: value }),
        }).catch(() => {});
      }),
      PushNotifications.addListener("registrationError", (err) => {
        console.error("[push] registration failed", err);
      }),
      PushNotifications.addListener("pushNotificationActionPerformed", (action) => {
        const url = action.notification.data?.url;
        // Only follow in-app paths.
        if (typeof url === "string" && url.startsWith("/") && !url.startsWith("//")) {
          router.push(url);
        }
      }),
    ];

    void registerIfAllowed();

    const maybeAsk = () => {
      void shouldAskForPush().then((ask) => {
        if (ask) setShowAsk(true);
      });
    };
    maybeAsk();
    window.addEventListener(PUSH_ASK_EVENT, maybeAsk);

    return () => {
      window.removeEventListener(PUSH_ASK_EVENT, maybeAsk);
      listeners.forEach((l) => void l.then((h) => h.remove()));
    };
  }, [router]);

  if (!showAsk) return null;

  const notNow = () => {
    snoozePushAsk();
    setShowAsk(false);
  };

  const turnOn = async () => {
    setShowAsk(false);
    await requestPushPermission();
  };

  return (
    <ModalSheet onClose={notNow} zIndex={60}>
      <ModalSheetBody>
        <div className="px-6 pt-8 pb-4 text-center space-y-3">
          <h2
            className="text-2xl font-light"
            style={{ fontFamily: "var(--font-display)", color: "var(--text)" }}
          >
            Stay in the loop
          </h2>
          <p className="text-sm leading-relaxed" style={{ color: "var(--text-muted)" }}>
            Know when someone comments, follows you, or uses one of your royalties
            links. Nothing else.
          </p>
        </div>
      </ModalSheetBody>
      <BottomCtaBar>
        <div className="space-y-2">
          <button
            onClick={turnOn}
            className="w-full rounded-xl py-3 text-sm font-medium text-white"
            style={{ background: "#2d5a27" }}
          >
            Turn on notifications
          </button>
          <button
            onClick={notNow}
            className="w-full rounded-xl py-3 text-sm"
            style={{ color: "var(--text-muted)" }}
          >
            Not now
          </button>
        </div>
      </BottomCtaBar>
    </ModalSheet>
  );
}
