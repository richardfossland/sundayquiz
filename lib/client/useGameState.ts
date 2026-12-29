"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { channels, events } from "@/lib/realtime";
import { Refetcher } from "@/lib/client/refetch";
import { useChannel } from "@/lib/client/useChannel";

const POLL_MS = 5000;
/** Players only, while their channel is up: hints do the work, the poll is a net. */
const POLL_SUBSCRIBED_MS = 15_000;

export interface GameStateOptions {
  /** A phone in the audience, not the one host/board screen. Every fetch costs
   * the database 5–6 queries, so N phones refetching on N events is what brings
   * it down: spread the refetches, cap the rate, poll slower while healthy. */
  player?: boolean;
  /** Events that change nothing on this screen → no refetch. */
  ignore?: readonly string[];
}

/** Every screen must follow these at once (a question opening starts a clock). */
const URGENT: readonly string[] = [events.status, events.quizAdvance, events.bingo];

/** Authoritative-state hook: fetch on mount, refetch on every broadcast hint,
 * on tab focus/online, and on a polling backstop while visible (the poll also
 * drives lazy mark-expiry on the server). `fetcher` must be stable or wrapped
 * in useCallback by the caller. */
export function useGameState<T>(
  gameId: string | null,
  fetcher: (() => Promise<T | null>) | null,
  onEvent?: (event: string, payload: Record<string, unknown>) => void,
  { player = false, ignore }: GameStateOptions = {},
) {
  const [state, setState] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fetcherRef = useRef(fetcher);
  const onEventRef = useRef(onEvent);
  useEffect(() => {
    fetcherRef.current = fetcher;
    onEventRef.current = onEvent;
  });

  const load = useCallback(async () => {
    const f = fetcherRef.current;
    if (!f) return;
    try {
      const next = await f();
      if (next !== null) {
        setState(next);
        setError(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "fetch_failed");
    }
  }, []);

  // Never two in flight, and a hint that lands mid-fetch runs one more after it
  // (it used to be dropped, which left the screen stale until the next poll).
  const refetcher = useRef<Refetcher | null>(null);
  useEffect(() => {
    const r = new Refetcher(
      load,
      player ? { jitterMs: 400, minGapMs: 1500 } : { minGapMs: 500 },
    );
    refetcher.current = r;
    return () => r.dispose();
  }, [load, player]);
  const refetch = useCallback(() => refetcher.current?.now(), []);
  const [subscribed, setSubscribed] = useState(false);

  // Initial + whenever the game changes.
  useEffect(() => {
    if (gameId && fetcher) void refetch();
  }, [gameId, fetcher, refetch]);

  // Broadcast hints → refetch (and let the caller react to specific events,
  // e.g. fire confetti on `bingo`).
  useChannel(gameId ? channels.game(gameId) : null, (event, payload) => {
    onEventRef.current?.(event, payload);
    if (ignore?.includes(event)) return;
    if (URGENT.includes(event)) refetch();
    else refetcher.current?.request();
  }, (status) => {
    setSubscribed(status === "SUBSCRIBED");
    // Hints may have been lost before a (re)join → catch up. Not on errors: when
    // Realtime is struggling, every phone refetching on every retry adds load.
    if (status === "SUBSCRIBED") refetcher.current?.request();
  });

  // A failed fetch ends the slow cadence too: the channel can be up while the
  // API is not, and recovery must not wait 15 s.
  const slow = player && subscribed && error === null;

  // Reconnect hardening: tab focus / network back → re-sync missed hints.
  useEffect(() => {
    if (!gameId) return;
    const sync = () => {
      if (document.visibilityState === "visible") void refetch();
    };
    window.addEventListener("focus", sync);
    window.addEventListener("online", sync);
    document.addEventListener("visibilitychange", sync);
    const poll = () => {
      if (document.visibilityState === "visible") refetcher.current?.request();
    };
    const timer = setInterval(poll, slow ? POLL_SUBSCRIBED_MS : POLL_MS);
    return () => {
      window.removeEventListener("focus", sync);
      window.removeEventListener("online", sync);
      document.removeEventListener("visibilitychange", sync);
      clearInterval(timer);
    };
  }, [gameId, refetch, slow]);

  return { state, error, refetch };
}
