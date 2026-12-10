import test from "node:test";
import assert from "node:assert/strict";
import { advancingTrackPosition, startSpotifyTrack } from "../src/game/spotifyStart.js";

const uri = "spotify:track:selected";
const playing = position => ({ position, paused: false, track_window: { current_track: { uri } } });

test("a new run needs two advancing positions on the requested recording", () => {
  const ready = advancingTrackPosition(uri, performance.now());
  assert.equal(ready(playing(48000)), false);
  assert.equal(ready(playing(48200)), false);
  assert.equal(ready(playing(100)), false);
  assert.equal(ready(playing(100)), false);
  assert.equal(ready({ ...playing(200), loading: true }), false);
  assert.equal(ready({ ...playing(300), track_window: { current_track: { uri: "previous" } } }), false);
  assert.equal(ready(playing(400)), false);
  assert.equal(ready(playing(450)), true);
});

test("SDK confirmation releases a run even when the play response is delayed", async () => {
  const state = playing(180);
  let requestSignal;
  const started = await startSpotifyTrack({
    requestStart: signal => {
      requestSignal = signal;
      return new Promise(resolve => signal.addEventListener("abort", () => resolve({ ok: true })));
    },
    confirmPlayback: async () => state,
    isCurrent: () => true,
  });
  assert.equal(started, state);
  assert.equal(requestSignal.aborted, true);
});

test("a cancelled run discards late confirmation and never sends a second command", async () => {
  let current = true;
  let requests = 0;
  const started = await startSpotifyTrack({
    requestStart: async () => { requests++; return { ok: true }; },
    confirmPlayback: async () => { current = false; return playing(180); },
    isCurrent: () => current,
  });
  assert.equal(started, null);
  assert.equal(requests, 1);
});
