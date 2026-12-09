// The settings, read when a request needs them, so that a missing value
// answers with a message instead of crashing the build.
export class ConfigError extends Error {}

export function apiSecret(): string {
  const s = process.env.PURPLEUME_API_SECRET;
  if (!s) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return s;
}

export function roomPasscode(): string {
  const p = process.env.ROOM_PASSCODE;
  if (!p || p.length < 12) throw new ConfigError('Set ROOM_PASSCODE to at least 12 characters (see .env.example).');
  return p;
}

// Room ids in the URL: lowercase letters, digits and dashes.
export const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,39}$/;
export const NAME_MAX = 40;
