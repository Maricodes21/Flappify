import test from "node:test";
import assert from "node:assert/strict";
import { getListeningDayRange, getLocalDayKey } from "../src/services/listeningHistory.js";

class MemoryStorage {
  values = new Map();
  clear() { this.values.clear(); }
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { this.values.set(key, String(value)); }
}
globalThis.localStorage = new MemoryStorage();
const {
  getDailyListeningTracks, getDailyRoundupTracks, getSpotifyDailyListening,
  recordDailyListeningTrack, saveSpotifyDailyListening,
} = await import("../src/services/storage.js");
const { getTodaysRecentlyPlayed } = await import("../src/services/spotify.js");

const now = new Date(2026, 10, 22, 20, 0).getTime();
const { start, end } = getListeningDayRange(now);
const played = (id, at = now - 60_000) => ({ id, name: id, played_at: new Date(at).toISOString() });
const ids = tracks => tracks.map(track => track.id);
test.beforeEach(() => localStorage.clear());

test("focus and home remount reads retain Spotify history after a game play", () => {
  saveSpotifyDailyListening("listener", [played("spotify-a"), played("spotify-b")], now);
  recordDailyListeningTrack({ id: "game-track" }, now);
  const expected = ["game-track", "spotify-a", "spotify-b"];
  for (let focusOrMount = 0; focusOrMount < 4; focusOrMount++) {
    assert.deepEqual(ids(getDailyRoundupTracks("listener", now)), expected);
  }
});

test("a partial or empty Spotify response cannot erase earlier listening", () => {
  saveSpotifyDailyListening("listener", [played("morning"), played("afternoon")], now);
  saveSpotifyDailyListening("listener", [played("evening", now + 100)], now + 100);
  saveSpotifyDailyListening("listener", [], now + 200);
  assert.deepEqual(ids(getDailyRoundupTracks("listener", now + 200)), ["evening", "morning", "afternoon"]);
});

test("replaying a track updates its time without counting it twice or losing the day's other tracks", () => {
  saveSpotifyDailyListening("listener", [played("repeat"), played("other")], now);
  recordDailyListeningTrack(played("repeat"), now);
  assert.deepEqual(ids(getDailyRoundupTracks("listener", now)), ["repeat", "other"]);
});

test("a day can retain more than fifty distinct game and Spotify tracks", () => {
  for (let i = 0; i < 65; i++) recordDailyListeningTrack({ id: `game-${i}` }, now - i);
  saveSpotifyDailyListening("listener", Array.from({ length: 70 }, (_, i) => played(`spotify-${i}`)), now);
  assert.equal(getDailyRoundupTracks("listener", now).length, 135);
});

test("Spotify caches are isolated by account and excluded when disconnected", () => {
  saveSpotifyDailyListening("alice", [played("alice-track")], now);
  saveSpotifyDailyListening("bob", [played("bob-track")], now);
  assert.deepEqual(ids(getDailyRoundupTracks("alice", now)), ["alice-track"]);
  assert.deepEqual(ids(getDailyRoundupTracks("bob", now)), ["bob-track"]);
  assert.deepEqual(getDailyRoundupTracks(null, now), []);
});

test("today excludes yesterday, tomorrow, old last-played, and undated entries", () => {
  recordDailyListeningTrack({ id: "yesterday" }, start - 1);
  recordDailyListeningTrack({ id: "today" }, start);
  recordDailyListeningTrack({ id: "tomorrow" }, end);
  localStorage.setItem("sf_lastPlayed", JSON.stringify({ id: "old-last-played", playedAt: start - 1 }));
  saveSpotifyDailyListening("listener", [played("old", start - 1), played("current", start), played("future", end), { id: "undated" }], now);
  assert.deepEqual(ids(getDailyRoundupTracks("listener", now)), ["today", "current"]);
  assert.deepEqual(ids(getDailyListeningTracks(3, now)), ["today", "yesterday", "old-last-played"]);
});

test("a new local day never reuses yesterday's Spotify cache or sync timestamp", () => {
  saveSpotifyDailyListening("listener", [played("yesterday")], now);
  assert.deepEqual(getSpotifyDailyListening("listener", end), { tracks: [], syncedAt: 0 });
  assert.deepEqual(getDailyRoundupTracks("listener", end), []);
});

test("local midnight and legacy UTC buckets work east of UTC", () => {
  const previousTimezone = process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone;
  process.env.TZ = "Africa/Johannesburg";
  try {
    const earlyMorning = Date.parse("2026-11-22T00:30:00+02:00");
    const morning = Date.parse("2026-11-22T08:00:00+02:00");
    assert.equal(getLocalDayKey(earlyMorning), "2026-11-22");
    localStorage.setItem("sf_daily_2026-11-21", JSON.stringify([{ id: "legacy-utc-track", recordedAt: earlyMorning }]));
    recordDailyListeningTrack({ id: "morning-game" }, morning);
    assert.deepEqual(ids(getDailyListeningTracks(1, morning)), ["morning-game", "legacy-utc-track"]);
    assert.equal(getListeningDayRange(earlyMorning).start, Date.parse("2026-11-22T00:00:00+02:00"));
  } finally {
    process.env.TZ = previousTimezone;
  }
});

test("local day ranges follow daylight saving instead of fixed 24-hour subtraction", () => {
  const previousTimezone = process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone;
  process.env.TZ = "America/New_York";
  try {
    const springDay = getListeningDayRange(new Date(2026, 2, 8, 12));
    const autumnDay = getListeningDayRange(new Date(2026, 10, 1, 12));
    assert.equal(springDay.end - springDay.start, 23 * 60 * 60 * 1000);
    assert.equal(autumnDay.end - autumnDay.start, 25 * 60 * 60 * 1000);
  } finally {
    process.env.TZ = previousTimezone;
  }
});

test("a damaged local bucket doesn't hide valid history from another source", () => {
  localStorage.setItem(`sf_daily_${getLocalDayKey(now)}`, "broken JSON");
  saveSpotifyDailyListening("listener", [played("spotify")], now);
  assert.deepEqual(ids(getDailyRoundupTracks("listener", now)), ["spotify"]);
});

test("Spotify sync paginates through more than 50 plays and filters at local midnight", async t => {
  const calls = [];
  const firstPage = Array.from({ length: 50 }, (_, i) => ({ track: { id: `track-${i}` }, played_at: new Date(now - i * 60_000).toISOString() }));
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const cursor = Number(new URL(url).searchParams.get("before"));
    calls.push({ cursor, options });
    return { ok: true, json: async () => ({ items: calls.length === 1 ? firstPage : [
      { track: { id: "older-today" }, played_at: new Date(start).toISOString() },
      { track: { id: "yesterday" }, played_at: new Date(start - 1).toISOString() },
      { track: null, played_at: new Date(start + 1).toISOString() },
    ] }) };
  });
  const tracks = await getTodaysRecentlyPlayed("test-token", { now });
  assert.equal(tracks.length, 51);
  assert.ok(ids(tracks).includes("older-today"));
  assert.ok(!ids(tracks).includes("yesterday"));
  assert.equal(calls.length, 2);
  assert.equal(calls[1].cursor, Date.parse(firstPage.at(-1).played_at));
});

test("a failed sync leaves the cached list and last-success timestamp intact", async t => {
  saveSpotifyDailyListening("listener", [played("cached")], now);
  for (const status of [401, 403, 429, 500]) {
    t.mock.method(globalThis, "fetch", async () => ({ ok: false, status }));
    await assert.rejects(getTodaysRecentlyPlayed("token", { now }), error => error.status === status);
    assert.deepEqual(ids(getDailyRoundupTracks("listener", now)), ["cached"]);
    assert.equal(getSpotifyDailyListening("listener", now).syncedAt, now);
    t.mock.restoreAll();
  }
});

test("a pagination failure does not present a partial result as a successful sync", async t => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    if (++calls > 1) throw new Error("offline");
    return { ok: true, json: async () => ({ items: Array.from({ length: 50 }, (_, i) => ({ track: { id: `track-${i}` }, played_at: new Date(now - i * 60_000).toISOString() })) }) };
  });
  await assert.rejects(getTodaysRecentlyPlayed("token", { now }), /offline/);
});
