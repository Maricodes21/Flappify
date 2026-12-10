export function getLocalDayKey(now = Date.now()) {
  const date = new Date(now);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function getListeningDayRange(now = Date.now(), days = 1) {
  const end = new Date(now);
  end.setHours(24, 0, 0, 0);
  const start = new Date(end);
  start.setDate(start.getDate() - days);
  return { start: start.getTime(), end: end.getTime() };
}

export function getListenedAt(track) {
  return Math.max(Number(track?.recordedAt) || 0, Number(track?.playedAt) || 0, Date.parse(track?.played_at) || 0);
}

export function mergeListeningTracks(...groups) {
  const tracks = new Map();
  for (const track of groups.flat()) {
    if (!track?.id) continue;
    const previous = tracks.get(track.id);
    if (!previous || getListenedAt(track) > getListenedAt(previous)) tracks.set(track.id, track);
  }
  return [...tracks.values()].sort((a, b) => getListenedAt(b) - getListenedAt(a));
}
