// POST /api/call {"action", ...}: the family member's side.
//
//   online  {passcode}             is the kiosk on
//   start   {passcode, name}       ring the kiosk; the caller's token and seat
//   status  {callId, seat}         ringing, answered, declined, missed, cancelled or ended
//   token   {callId, seat}         a fresh token for the SDK's getToken
//   cancel  {callId, seat}         hang up before the kiosk answered
//
// On Vercel this file is a function. On your computer and on Render,
// server.mjs imports it and calls the same POST.
import { callState, callerToken, cancelCall, presence, startCall } from './_calls.js';
import { cleanName, clientIp, handle, identityOf, isFamily, json } from './_lib.js';
import { store } from './_store.js';

/** Wrong passcodes allowed per address in ten minutes. */
const TRIES = 10;

export async function POST(request) {
  return handle(async () => {
    const body = await request.json().catch(() => null);
    const action = body?.action;

    if (action === 'online' || action === 'start') {
      // The family passcode stands in for your sign-in: only the family calls.
      if (!isFamily(body.passcode)) {
        const tries = await store().incr(`tries:${clientIp(request)}`, 600);
        return tries > TRIES ? json({ error: 'too many tries, wait ten minutes' }, 429) : json({ error: 'wrong passcode' }, 403);
      }
      if (action === 'online') {
        const r = await presence();
        return json(r.body, r.status);
      }
      const name = cleanName(body.name);
      if (!name) return json({ error: 'name: 1 to 40 characters' }, 400);
      const r = await startCall(name);
      return json(r.body, r.status);
    }

    // The rest belongs to one call: the seat proves the page started it.
    const callId = typeof body?.callId === 'string' ? body.callId : '';
    if (!identityOf(callId, body?.seat)) return json({ error: 'seat: not for this call' }, 403);
    if (action === 'status') {
      const call = await callState(callId);
      return json({ state: call?.state ?? 'gone' });
    }
    if (action === 'token') {
      const r = await callerToken(callId);
      return json(r.body, r.status);
    }
    if (action === 'cancel') {
      const r = await cancelCall(callId);
      return json(r.body, r.status);
    }
    return json({ error: 'action: online, start, status, token or cancel' }, 400);
  });
}
