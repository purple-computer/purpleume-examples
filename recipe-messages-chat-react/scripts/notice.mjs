// Posts a notice into the chat of a room from your server, through the REST API:
//
//   npm run notice -- <room> "The recording starts in one minute"
//
// The line arrives without a sender, and ChatPanel shows it as a notice. Only
// the people in the room with messages open receive it.
import { pathToFileURL } from 'node:url';

import { PurpleumeClient } from '@purpleume/server';

export const CHAT_TOPIC = 'chat';
const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,63}$/;

/** Checks the input and sends it with `client` (a PurpleumeClient). */
export async function postNotice(client, room, text) {
  if (!ROOM_RE.test(room ?? '')) throw new Error('room: 3 to 64 lowercase letters, digits or dashes');
  const payload = (text ?? '').trim();
  if (!payload) throw new Error('the notice is empty');
  if (Buffer.byteLength(payload) > 4096) throw new Error('the notice is longer than 4096 bytes');
  await client.rooms.sendMessage(room, { payload, topic: CHAT_TOPIC });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const apiSecret = process.env.PURPLEUME_API_SECRET;
  if (!apiSecret) {
    console.error('Set PURPLEUME_API_SECRET in .env (see .env.example).');
    process.exit(1);
  }
  const [room, ...words] = process.argv.slice(2);
  try {
    await postNotice(new PurpleumeClient({ apiSecret }), room, words.join(' '));
    console.log(`Sent to ${room}.`);
  } catch (err) {
    console.error(err.code ? `${err.code}: ${err.message}` : err.message);
    process.exit(1);
  }
}
