export function formatDuration(seconds: number): string {
  if (seconds < 60) {
    return `${String(seconds)} seconds`;
  }
  return `${String(Math.ceil(seconds / 60))} minutes`;
}
