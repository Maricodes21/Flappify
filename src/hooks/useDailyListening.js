import { useEffect, useRef, useState } from "react";
import { getTodaysRecentlyPlayed } from "../services/spotify.js";
import { getDailyRoundupTracks, getSpotifyDailyListening, saveSpotifyDailyListening } from "../services/storage.js";
import { getLocalDayKey } from "../services/listeningHistory.js";

export default function useDailyListening(token, userId) {
  const accountId = token ? userId : null;
  const readSnapshot = () => ({
    accountId,
    day: getLocalDayKey(),
    tracks: getDailyRoundupTracks(accountId),
    syncedAt: getSpotifyDailyListening(accountId).syncedAt,
  });
  const [snapshot, setSnapshot] = useState(readSnapshot);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState("");
  const syncRef = useRef(() => {});

  useEffect(() => {
    let cancelled = false;
    let pending = false;
    let day = getLocalDayKey();
    const controller = new AbortController();
    const refresh = () => setSnapshot(readSnapshot());
    const sync = async (force = false) => {
      if (cancelled || pending || !token || !accountId) return;
      if (!force && Date.now() - getSpotifyDailyListening(accountId).syncedAt < 60_000) return;
      pending = true;
      setSyncing(true);
      setError("");
      const requestDay = getLocalDayKey();
      let crossedMidnight = false;
      try {
        const tracks = await getTodaysRecentlyPlayed(token, { signal: controller.signal });
        if (cancelled) return;
        crossedMidnight = requestDay !== getLocalDayKey();
        if (!crossedMidnight) saveSpotifyDailyListening(accountId, tracks);
        refresh();
      } catch (failure) {
        if (cancelled) return;
        setError(failure.status === 401 || failure.status === 403
          ? "Reconnect Spotify to sync. Saved tracks kept."
          : failure.status === 429
            ? "Spotify is busy. Saved tracks kept. Try again shortly."
            : "Couldn't sync Spotify. Saved tracks kept. Try again.");
      } finally {
        pending = false;
        if (!cancelled) {
          if (crossedMidnight) void sync(true);
          else setSyncing(false);
        }
      }
    };
    const onFocus = () => { refresh(); void sync(); };
    const onVisible = () => { if (document.visibilityState === "visible") onFocus(); };
    syncRef.current = () => sync(true);
    setSyncing(false);
    setError("");
    refresh();
    void sync();
    window.addEventListener("focus", onFocus);
    window.addEventListener("storage", refresh);
    document.addEventListener("visibilitychange", onVisible);
    const timer = setInterval(() => {
      if (day === getLocalDayKey()) return;
      day = getLocalDayKey();
      onFocus();
    }, 60_000);
    return () => {
      cancelled = true;
      controller.abort();
      syncRef.current = () => {};
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("storage", refresh);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [token, accountId]);

  const current = snapshot.accountId === accountId && snapshot.day === getLocalDayKey() ? snapshot : readSnapshot();
  return { tracks: current.tracks, syncedAt: current.syncedAt, syncing, error, sync: () => syncRef.current() };
}
