// The projects that are lent out: a sample that lists every room of its project,
// or whose rooms have fixed names, gets a project of its own for the session.
// Before the next visitor gets it, every token the last visitor may hold stops
// working, its rooms are closed and its settings put back.

const API = process.env.PURPLEUME_API_URL || 'https://api.purpleume.com';
const HOOK = process.env.DEMO_HOOK || 'https://hooks-demo.purpleume.com/';
// Every field by name: the API merges actions and thresholds, so an empty object would keep what the last visitor set.
const SETTINGS = {
  enabled: process.env.DEMO_POOL_MODERATION !== 'off', mode: 'auto', failMode: 'open', sources: ['camera', 'screen'],
  actions: { sexual: 'notify', violence: 'notify', dangerous: 'notify' }, thresholds: { sexual: 0.8, violence: 0.8, dangerous: 0.8 },
  allowTokenOverride: false, allowRemoteProcessing: true, allowDistillation: false, allowExternalProcessing: false,
};

/** @returns {{ project: string, api_secret: string, webhook_secret: string }[]} */
export const readPool = () => JSON.parse(process.env.DEMO_POOL || '[]');

export const call = async (slot, method, path, body) => {
  const r = await fetch(API + path, { method, headers: { authorization: 'Bearer ' + slot.api_secret, 'content-type': 'application/json' }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(8000) });
  if (!r.ok && r.status !== 404) throw new Error(`${method} ${path.split('?')[0]} ${r.status}`);
  return r.status === 200 || r.status === 201 ? r.json() : null;
};

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

/**
 * Every connection token of the project issued so far is refused from now on.
 * Returns the instant (ms) from which a token is accepted again. A project that
 * cannot say so is not lent: closing a room does not stop a token for it, and
 * the next visitor gets the same project and, in many samples, the same room name.
 */
export async function revoke(slot) {
  const r = await call(slot, 'POST', '/v1/tokens/revoke-all');
  const from = Date.parse(r?.tokensValidFrom);
  if (!Number.isFinite(from)) throw new Error('POST /v1/tokens/revoke-all gave no tokensValidFrom');
  return from;
}

export async function clean(slot, now = Date.now, wait = sleep) {
  // The last visitor's container is gone (launcher.mjs stops it before it gives the
  // project back): no token of theirs is younger than this, by this machine's clock.
  const started = now();
  let from = await revoke(slot);
  for (let i = 0; i < 20; i++) {
    const { data } = await call(slot, 'GET', '/v1/rooms?limit=100');
    if (!data.length) break;
    for (const r of data) await call(slot, 'DELETE', `/v1/rooms/${encodeURIComponent(r.name)}?region=${r.region}`);
    await new Promise((ok) => setTimeout(ok, 1000));
  }
  for (const w of (await call(slot, 'GET', '/v1/webhooks')).data) if (w.url !== HOOK) await call(slot, 'DELETE', `/v1/webhooks/${w.id}`);
  await call(slot, 'PATCH', '/v1/moderation/settings', SETTINGS);
  // A sample signs its tokens with this machine's clock, the API judges them by its own.
  // If this clock is ahead, a token of the last seconds is younger than the instant:
  // revoke again until the instant has passed the start of the cleaning by this clock too.
  for (let i = 0; from <= started && i < 30; i++) {
    await wait(1000);
    from = await revoke(slot);
  }
  if (from <= started) throw new Error('the clock of this machine is more than 30 s ahead of the API');
  // Not lent before the instant: the next visitor's first token has to be accepted.
  await wait(Math.max(0, from - now()));
}

export class Pool {
  /** Every project is cleaned first: a restart may have left rooms behind. */
  constructor(slots = readPool(), cleanFn = clean) {
    this.free = [];
    this.clean = cleanFn;
    for (const s of slots) this.release(s);
  }
  /** The project that has rested longest, or null. */
  take() { return this.free.shift() || null; }
  release(slot) {
    const again = (wait) => this.clean(slot).then(() => void this.free.push(slot), (e) => {
      console.error('pool', slot.project, String(e).slice(0, 200));
      setTimeout(() => again(Math.min(wait * 2, 60000)), wait).unref?.();
    });
    return again(2000);
  }
}
