// The ringing service: a family member starts a call, the kiosk sees it on
// its next poll, and answers or declines. Ringing a device is not part of
// purpleUMe; this file is what your server does instead, with a store that
// all instances share. Vercel does not turn files whose name starts with "_"
// into functions.
import { randomBytes, randomUUID } from 'node:crypto';

import { mintCallToken, seatFor } from './_lib.js';
import { store } from './_store.js';

/** How long the kiosk rings before the call counts as missed. */
export const RING_SECONDS = 45;
/** The kiosk counts as online when it polled within this time. */
export const ONLINE_SECONDS = 30;
/** While answered, the kiosk's polls keep the call alive; without them it ends after this. */
const IN_CALL_SECONDS = 90;
const CALL_SECONDS = 3 * 3600;
/** Every token of the kiosk has this identity: one kiosk per deployment. */
export const KIOSK_IDENTITY = 'kiosk';

const answer = (status, body) => ({ status, body });
const ringing = (call, now) => call?.state === 'ringing' && now - call.at < RING_SECONDS * 1000;

/** A family member calls the kiosk. The caller joins the room at once and waits there. */
export async function startCall(callerName, now = Date.now()) {
  const s = store();
  if (await s.get('answered')) return answer(409, { error: 'The kiosk is on another call. Try again later.' });
  const id = randomBytes(8).toString('hex');
  // Only one call rings at a time: add() fails while another one does.
  if (!(await s.add('ring', id, RING_SECONDS))) return answer(409, { error: 'Someone else is calling the kiosk right now.' });
  const callerIdentity = `family-${randomUUID()}`;
  const call = { id, room: `kiosk-call-${id}`, callerName, callerIdentity, state: 'ringing', at: now };
  await s.set(`call:${id}`, call, CALL_SECONDS);
  return answer(200, {
    callId: id,
    token: mintCallToken(call.room, callerIdentity, callerName),
    seat: seatFor(id, callerIdentity),
    ringSeconds: RING_SECONDS,
  });
}

/** The call as its caller sees it; a call that rang too long becomes missed. */
export async function callState(id, now = Date.now()) {
  const s = store();
  const call = await s.get(`call:${id}`);
  if (!call) return null;
  if (call.state === 'ringing' && !ringing(call, now)) {
    call.state = 'missed';
    await s.set(`call:${id}`, call, CALL_SECONDS);
    if ((await s.get('ring')) === id) await s.del('ring');
  }
  if (call.state === 'answered' && (await s.get('answered')) !== id) call.state = 'ended';
  return call;
}

/** A fresh token for the caller, while the call rings or goes on (the SDK's getToken). */
export async function callerToken(id) {
  const call = await callState(id);
  if (!call || !['ringing', 'answered'].includes(call.state)) return answer(410, { error: 'This call is over.' });
  return answer(200, { token: mintCallToken(call.room, call.callerIdentity, call.callerName) });
}

/** The caller hangs up before the kiosk answered. */
export async function cancelCall(id) {
  const s = store();
  const call = await callState(id);
  if (call?.state === 'ringing') {
    await s.set(`call:${id}`, { ...call, state: 'cancelled' }, CALL_SECONDS);
    if ((await s.get('ring')) === id) await s.del('ring');
  }
  return answer(200, { state: call?.state === 'ringing' ? 'cancelled' : (call?.state ?? 'gone') });
}

/**
 * The kiosk's poll, every few seconds: it says the kiosk is on, and returns
 * the call that is ringing. During a call the kiosk sends its call id, which
 * keeps the call from being taken for over.
 */
export async function poll(inCall, now = Date.now()) {
  const s = store();
  await s.set('seen', now, ONLINE_SECONDS * 2);
  if (inCall && (await s.get('answered')) === inCall) await s.set('answered', inCall, IN_CALL_SECONDS);
  const id = await s.get('ring');
  const call = id ? await s.get(`call:${id}`) : null;
  if (!ringing(call, now)) return answer(200, { ring: null });
  return answer(200, { ring: { callId: call.id, callerName: call.callerName, secondsLeft: Math.ceil((call.at + RING_SECONDS * 1000 - now) / 1000) } });
}

/** The kiosk answers: its token for the call's room. Asked again, it gives a fresh token (reconnects). */
export async function answerCall(id, kioskName, now = Date.now()) {
  const s = store();
  const call = await s.get(`call:${id}`);
  const again = call?.state === 'answered' && (await s.get('answered')) === id;
  if (!again && !ringing(call, now)) return answer(410, { error: 'This call is no longer ringing.' });
  if (!again) {
    await s.set(`call:${id}`, { ...call, state: 'answered' }, CALL_SECONDS);
    await s.set('answered', id, IN_CALL_SECONDS);
    if ((await s.get('ring')) === id) await s.del('ring');
  }
  return answer(200, { token: mintCallToken(call.room, KIOSK_IDENTITY, kioskName), callerName: call.callerName });
}

/** The kiosk declines, or ends the call it answered. */
export async function finishCall(id, how) {
  const s = store();
  const call = await s.get(`call:${id}`);
  if (!call) return answer(200, { state: 'gone' });
  if (how === 'decline' && call.state === 'ringing') {
    await s.set(`call:${id}`, { ...call, state: 'declined' }, CALL_SECONDS);
    if ((await s.get('ring')) === id) await s.del('ring');
    return answer(200, { state: 'declined' });
  }
  if (how === 'end' && (await s.get('answered')) === id) await s.del('answered');
  return answer(200, { state: how === 'end' ? 'ended' : call.state });
}

/** For the family page: is the kiosk on, and when was it last seen. */
export async function presence(now = Date.now()) {
  const seen = await store().get('seen');
  return answer(200, { online: !!seen && now - seen < ONLINE_SECONDS * 1000, lastSeen: seen ? new Date(seen).toISOString() : null });
}
