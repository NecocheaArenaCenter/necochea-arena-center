import { useEffect, useRef, useState } from "react";
import { fetchDataVersion } from "./api";

export const DATA_VERSION_POLL_MS = 3000;

/**
 * Polls /api/data-version and returns an incrementing tick whenever the shared
 * SQLite signature changes. Polling pauses while the tab is hidden or while a
 * caller passes `paused` (open modal/form), and fetches immediately on
 * visibility change. Errors are ignored so the last data stays on screen.
 */
export function useDataVersion(paused = false, pollMs = DATA_VERSION_POLL_MS): number {
  const [tick, setTick] = useState(0);
  const signatureRef = useRef<string | null>(null);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let inFlight = false;

    const clearTimer = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const isHidden = () =>
      typeof document !== "undefined" && document.visibilityState === "hidden";

    const schedule = () => {
      clearTimer();
      if (!alive || paused || pollMs <= 0 || isHidden()) return;
      timer = setTimeout(() => {
        timer = null;
        void check();
      }, pollMs);
    };

    const check = async () => {
      if (!alive || inFlight || paused || isHidden()) return;
      inFlight = true;
      try {
        const payload = await fetchDataVersion();
        if (!alive || paused) return;
        const signature = payload?.signature;
        if (typeof signature === "string" && signature.length > 0) {
          const previous = signatureRef.current;
          signatureRef.current = signature;
          if (previous !== null && previous !== signature) {
            setTick((value) => value + 1);
          }
        }
      } catch {
        // Keep the last data; the next scheduled poll retries.
      } finally {
        inFlight = false;
        schedule();
      }
    };

    const onVisibilityChange = () => {
      if (!alive) return;
      if (isHidden()) {
        clearTimer();
        return;
      }
      if (paused) return;
      clearTimer();
      void check();
    };

    if (!paused) {
      void check();
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibilityChange);
    }

    return () => {
      alive = false;
      clearTimer();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityChange);
      }
    };
  }, [paused, pollMs]);

  return tick;
}
