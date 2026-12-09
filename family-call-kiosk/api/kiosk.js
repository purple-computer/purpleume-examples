// POST /api/kiosk {"action", "callId"?, "name"?}: the tablet's side, with
// `Authorization: Bearer <KIOSK_SECRET>`.
//
//   poll     every few seconds: "I am on", and the call that is ringing
//   answer   the token for the call's room (asked again, a fresh one)
//   decline  the call stops ringing
//   end      the kiosk hung up or the caller left
//
// On Vercel this file is a function. On your computer and on Render,
// server.mjs imports it and calls the same POST.
import { answerCall, finishCall, poll } from './_calls.js';
import { cleanName, handle, isKiosk, json } from './_lib.js';

const CALL_ID = /^[0-9a-f]{16}$/;

export async function POST(request) {
  return handle(async () => {
    // Only the tablet holds the kiosk secret: nobody else can pick up its calls.
    if (!isKiosk(request)) return json({ error: 'not the kiosk: check the kiosk secret' }, 401);
    const body = await request.json().catch(() => null);
    const callId = typeof body?.callId === 'string' && CALL_ID.test(body.callId) ? body.callId : null;
    let r;
    switch (body?.action) {
      case 'poll':
        r = await poll(callId);
        break;
      case 'answer':
        if (!callId) return json({ error: 'callId missing' }, 400);
        r = await answerCall(callId, cleanName(body.name) ?? 'Home');
        break;
      case 'decline':
      case 'end':
        if (!callId) return json({ error: 'callId missing' }, 400);
        r = await finishCall(callId, body.action);
        break;
      default:
        return json({ error: 'action: poll, answer, decline or end' }, 400);
    }
    return json(r.body, r.status);
  });
}
