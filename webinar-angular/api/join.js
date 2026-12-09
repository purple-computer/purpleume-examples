// POST /api/join {"name", "passcode"?}: signs the visitor in for this webinar.
// With the presenter passcode they present; without one they attend.
//
// On Vercel this file is a function. On your computer and on Render,
// server/index.ts imports it and calls the same POST.
import { randomUUID } from 'node:crypto';

import { cleanText, clientIp, cookieHeader, handle, json, presenterPasscode, tooManyTries } from './_lib.js';
import { kv } from './_kv.js';

export async function POST(request) {
  return handle(async () => {
    const body = await request.json().catch(() => null);
    const name = cleanText(body?.name, 40);
    if (!name) return json({ error: 'name: 1 to 40 characters' }, 400);
    const passcode = typeof body?.passcode === 'string' ? body.passcode : '';
    if (passcode && !presenterPasscode(passcode)) {
      if (await tooManyTries(kv(), clientIp(request))) return json({ error: 'too many tries, wait ten minutes' }, 429);
      return json({ error: 'wrong presenter passcode' }, 403);
    }
    const role = passcode ? 'presenter' : 'attendee';
    const session = { id: randomUUID().slice(0, 13), name, role };
    return json({ role, name }, 200, { 'set-cookie': cookieHeader(session) });
  });
}
