// Walkarounds: their rooms and the vehicle's name.

/** Rooms of this app: `walk-` and 12 hex digits. */
export const ROOM_PREFIX = 'walk-';

/** A vehicle: trimmed, without control characters, at most 80 characters. */
export function cleanVehicle(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 80);
}
