// "4 min" or "35 s": how long a patient has been waiting, for the clinic list.
export function waitTime(since: number | undefined, now: number): string {
  if (since === undefined) return '';
  const s = Math.max(0, Math.floor((now - since) / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min`;
}
