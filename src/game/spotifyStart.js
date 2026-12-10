export function advancingTrackPosition(uri, startRequestedAt) {
  let baseline = null;
  return state => {
    if (state?.paused !== false || state.loading || state.track_window?.current_track?.uri !== uri || !Number.isFinite(state.position)) {
      baseline = null;
      return false;
    }
    // A same-song replay can briefly report the tail of the previous run.
    if (startRequestedAt !== undefined && state.position > performance.now() - startRequestedAt + 1000) {
      baseline = null;
      return false;
    }
    if (baseline === null || state.position < baseline) baseline = state.position;
    return state.position - baseline >= 40;
  };
}

export function usesMobileSpotifyStart({ userAgent = '', platform = '', maxTouchPoints = 0 }) {
  return /Android|iPhone|iPad|iPod/i.test(userAgent) || (platform === 'MacIntel' && maxTouchPoints > 1);
}

export async function startSpotifyTrack({ requestStart, confirmPlayback, isCurrent }) {
  for (let attempt = 0; attempt < 2 && isCurrent(); attempt += 1) {
    const controller = new AbortController();
    let timer;
    try {
      // The SDK can start before the HTTP response arrives. Watch both so
      // network latency doesn't cost the player the beginning of the song.
      const request = requestStart(controller.signal);
      const confirmed = confirmPlayback(controller.signal).then(state => ({ state }));
      const outcome = await Promise.race([
        confirmed,
        request.then(response => response.ok ? confirmed : { status: response.status }, () => confirmed),
        new Promise(resolve => { timer = setTimeout(() => resolve({}), 12000); }),
      ]);
      if (!isCurrent()) return null;
      if (outcome.state) return outcome.state;
      if (outcome.status !== 404 && !(outcome.status >= 500)) return null;
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }
  return null;
}
