"use client";

import { useEffect, useRef, useState } from "react";
import { lightImpact } from "@/lib/haptics";

/** How far (after resistance) the user must pull before release refreshes. */
const THRESHOLD = 64;
/** Maximum visible pull distance. */
const MAX_PULL = 96;
/** Height the indicator holds while the refresh is running. */
const REFRESHING_HEIGHT = 48;
/** Keep the spinner up at least this long so it never just flickers. */
const MIN_SPIN_MS = 600;

/**
 * Pull-to-refresh for pages that scroll the window (like the feed).
 *
 * Only engages when the page is already at the very top and the drag is
 * mostly vertical, so horizontal swipes (filter chips) and normal scrolling
 * are unaffected. Listeners are passive — native scrolling is never blocked.
 * State lives here, so pulling re-renders only this small indicator.
 */
export default function PullToRefresh({
  onRefresh,
}: {
  onRefresh: () => Promise<unknown>;
}) {
  const [pull, setPull] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const startY = useRef<number | null>(null);
  const startX = useRef(0);
  const pullRef = useRef(0);
  const crossedRef = useRef(false);
  const refreshingRef = useRef(false);
  const onRefreshRef = useRef(onRefresh);

  useEffect(() => {
    onRefreshRef.current = onRefresh;
  }, [onRefresh]);

  useEffect(() => {
    const setPullValue = (value: number) => {
      pullRef.current = value;
      setPull(value);
    };

    const reset = () => {
      startY.current = null;
      crossedRef.current = false;
      setDragging(false);
      setPullValue(0);
    };

    const onStart = (e: TouchEvent) => {
      const modalOpen = document.body.style.overflow === "hidden";
      if (
        refreshingRef.current ||
        modalOpen ||
        e.touches.length !== 1 ||
        window.scrollY > 0
      ) {
        startY.current = null;
        return;
      }
      startY.current = e.touches[0].clientY;
      startX.current = e.touches[0].clientX;
    };

    const onMove = (e: TouchEvent) => {
      if (startY.current === null) return;
      const dy = e.touches[0].clientY - startY.current;
      const dx = Math.abs(e.touches[0].clientX - startX.current);

      // Scrolling down, sideways, or the page has moved: not a pull.
      if (dy <= 0 || dx > dy || window.scrollY > 0) {
        if (pullRef.current > 0) reset();
        return;
      }

      const next = Math.min(dy * 0.5, MAX_PULL);
      setDragging(true);
      setPullValue(next);

      // One light tap the moment a release would refresh, like native iOS.
      if (next >= THRESHOLD && !crossedRef.current) {
        crossedRef.current = true;
        void lightImpact();
      } else if (next < THRESHOLD) {
        crossedRef.current = false;
      }
    };

    const onEnd = () => {
      if (startY.current === null) return;
      const shouldRefresh = pullRef.current >= THRESHOLD;
      reset();
      if (!shouldRefresh) return;

      refreshingRef.current = true;
      setRefreshing(true);
      const minSpin = new Promise((resolve) => setTimeout(resolve, MIN_SPIN_MS));
      void Promise.allSettled([onRefreshRef.current(), minSpin]).then(() => {
        refreshingRef.current = false;
        setRefreshing(false);
      });
    };

    window.addEventListener("touchstart", onStart, { passive: true });
    window.addEventListener("touchmove", onMove, { passive: true });
    window.addEventListener("touchend", onEnd);
    window.addEventListener("touchcancel", onEnd);
    return () => {
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onEnd);
      window.removeEventListener("touchcancel", onEnd);
    };
  }, []);

  const height = refreshing ? REFRESHING_HEIGHT : pull;
  const progress = Math.min(pull / THRESHOLD, 1);

  return (
    <div
      className="flex items-center justify-center overflow-hidden"
      style={{
        height,
        transition: dragging ? "none" : "height 200ms ease",
      }}
      role={refreshing ? "status" : undefined}
      aria-label={refreshing ? "Refreshing feed" : undefined}
      aria-hidden={refreshing ? undefined : true}
    >
      {(refreshing || pull > 0) && (
        <div
          className={`h-5 w-5 rounded-full border-2 ${refreshing ? "animate-spin" : ""}`}
          style={{
            borderColor: "rgba(45,90,39,0.18)",
            borderTopColor: "#2d5a27",
            opacity: refreshing ? 1 : progress,
            transform: refreshing ? undefined : `rotate(${progress * 270}deg)`,
          }}
        />
      )}
    </div>
  );
}
