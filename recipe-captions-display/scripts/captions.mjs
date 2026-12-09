// npm run captions -- <room> [speaker]: sends a few lines of captions into a
// room through the REST API, the way a captioning program would: partial
// text that grows, then the final text of the same segment. Use it to try the
// page without speech recognition.
//
// Messages your server sends have no `from`, and the page accepts them. A real
// captioning program joins the room as the participant `captioner` instead
// (see the README) and sends the same payloads with send_transcript.
import { pathToFileURL } from 'node:url';

import { PurpleumeClient } from '@purpleume/server';

export const LINES = [
  'Good morning, everyone',
  'Today we look at the release plan for next week',
  'Captions are partial while the words come in, and final at the end of a sentence',
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The partial texts of a line, word by word, then the final one. */
export function steps(line) {
  const words = line.split(' ');
  return words.map((_, i) => ({ text: words.slice(0, i + 1).join(' '), final: i === words.length - 1 }));
}

/** Sends every line as one segment. Returns the number of messages sent. */
export async function play(client, room, { speaker, lines = LINES, pause = 250, wait = sleep, first = Date.now() } = {}) {
  let sent = 0;
  for (const [n, line] of lines.entries()) {
    const segment = `${first}-${n}`;
    for (const step of steps(line)) {
      const payload = JSON.stringify({ segment, text: step.text, final: step.final, language: 'en', ...(speaker ? { speaker } : {}) });
      await client.rooms.sendMessage(room, { topic: 'transcript', payload });
      sent++;
      await wait(step.final ? pause * 4 : pause);
    }
  }
  return sent;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [room, speaker = 'captions-demo'] = process.argv.slice(2);
  if (!room) {
    console.error('Usage: npm run captions -- <room> [speaker]');
    process.exit(2);
  }
  if (!process.env.PURPLEUME_API_SECRET) {
    console.error('Set PURPLEUME_API_SECRET in .env (see .env.example).');
    process.exit(2);
  }
  const client = new PurpleumeClient({ apiSecret: process.env.PURPLEUME_API_SECRET });
  try {
    const n = await play(client, room, { speaker });
    console.log(`Sent ${n} caption messages to ${room}.`);
  } catch (err) {
    // not_found: nobody is in the room right now.
    console.error(`Not sent: ${err.code ?? err.message}`);
    process.exit(1);
  }
}
