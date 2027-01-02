export function flightPercent(value: number) {
  return Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : 'Unavailable';
}

export function flightDuration(value: number) {
  if (!Number.isFinite(value)) return 'Unavailable';
  const seconds = Math.max(0, Math.ceil(value));
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} m ${seconds % 60} s`;
}
