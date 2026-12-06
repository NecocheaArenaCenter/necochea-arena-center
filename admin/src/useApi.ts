import { useEffect, useRef, useState } from "react";

export interface ApiState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
}

export interface UseApiOptions {
  /** When set, refetch in the background every `pollMs` milliseconds while the tab is visible. */
  pollMs?: number;
}

export interface UseApiState<T> extends ApiState<T> {
  /** True while a background poll is in flight (data is kept on screen). */
  refreshing: boolean;
  /** Timestamp (ms) of the last successful load, or null before the first success. */
  updatedAt: number | null;
}

export function useApi<T>(
  loader: () => Promise<T>,
  deps: readonly unknown[],
  options: UseApiOptions = {}
): UseApiState<T> {
  const pollMs = options.pollMs ?? 0;
  const loaderRef = useRef(loader);
  loaderRef.current = loader;

  const [state, setState] = useState<UseApiState<T>>({
    data: null,
    loading: true,
    error: null,
    refreshing: false,
    updatedAt: null,
  });

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let loaded = false;
    let inFlight = false;

    const clearTimer = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const schedule = () => {
      if (!alive || pollMs <= 0) return;
      clearTimer();
      timer = setTimeout(tick, pollMs);
    };

    const tick = () => {
      timer = null;
      if (!alive || inFlight) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        schedule();
        return;
      }
      void run(true);
    };

    const run = (background: boolean): Promise<void> => {
      if (!alive || inFlight) return Promise.resolve();
      inFlight = true;
      if (background) {
        setState((previous) => ({ ...previous, refreshing: true }));
      } else {
        setState((previous) => ({
          ...previous,
          loading: true,
          error: null,
          refreshing: false,
        }));
      }
      return loaderRef.current().then(
        (data) => {
          inFlight = false;
          if (!alive) return;
          loaded = true;
          setState({
            data,
            loading: false,
            error: null,
            refreshing: false,
            updatedAt: Date.now(),
          });
          schedule();
        },
        (error: unknown) => {
          inFlight = false;
          if (!alive) return;
          loaded = true;
          setState((previous) => ({
            data: background ? previous.data : null,
            loading: false,
            error: error instanceof Error ? error.message : String(error),
            refreshing: false,
            updatedAt: previous.updatedAt,
          }));
          schedule();
        }
      );
    };

    const onVisibilityChange = () => {
      if (!alive || pollMs <= 0) return;
      if (typeof document === "undefined" || document.visibilityState !== "visible") return;
      clearTimer();
      void run(loaded);
    };

    void run(false);
    if (pollMs > 0) {
      schedule();
      if (typeof document !== "undefined") {
        document.addEventListener("visibilitychange", onVisibilityChange);
      }
    }

    return () => {
      alive = false;
      clearTimer();
      if (pollMs > 0 && typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityChange);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, pollMs]);

  return state;
}
