export function seconds(until: number, now: number) {
  const s = Math.max(0, Math.ceil((until - now) / 1000));
  return String(Math.floor(s / 60)) + ":" + String(s % 60).padStart(2, "0");
}
