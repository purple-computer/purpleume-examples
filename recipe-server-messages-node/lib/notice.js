// Messages from this server to the people in a room. They travel on their own
// topic, so the page tells them apart from anything a participant could send.
import { purpleume } from './purpleume.js';

/** The topic of every message this server sends. */
export const SYSTEM_TOPIC = 'system';
/** What the page knows how to show. */
export const KINDS = ['announcement', 'welcome'];
export const TEXT_MAX = 500;

/** The payload: small JSON, at most 4096 bytes in all. */
export function noticePayload(kind, text) {
  return JSON.stringify({ kind, text });
}

/**
 * Sends a notice to everyone in the room, or only to the identities in `to`
 * (1 to 16). The room must be open: with nobody in it, or none of `to` in it,
 * purpleUMe answers not_found and nothing is sent.
 */
export async function sendNotice(room, kind, text, to) {
  await purpleume().rooms.sendMessage(room, {
    topic: SYSTEM_TOPIC,
    payload: noticePayload(kind, text),
    ...(to?.length ? { to } : {}),
  });
}
