export const BASE_TRACK_POINTS = 100;

export function calculateTrackPoints(pickedByCount) {
  const count = Math.max(1, Math.floor(Number(pickedByCount) || 1));
  return Math.max(1, Math.round(BASE_TRACK_POINTS / count));
}
