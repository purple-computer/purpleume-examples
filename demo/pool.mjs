// The projects that are lent out: a sample that lists every room of its project,
// or whose rooms have fixed names, gets a project of its own for the session.
// Before the next visitor gets it, its rooms are closed and its settings put back.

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

export async function clean(slot) {
  for (let i = 0; i < 20; i++) {
    const { data } = await call(slot, 'GET', '/v1/rooms?limit=100');
    if (!data.length) break;
    for (const r of data) await call(slot, 'DELETE', `/v1/rooms/${encodeURIComponent(r.name)}?region=${r.region}`);
    await new Promise((ok) => setTimeout(ok, 1000));
  }
  for (const w of (await call(slot, 'GET', '/v1/webhooks')).data) if (w.url !== HOOK) await call(slot, 'DELETE', `/v1/webhooks/${w.id}`);
  await call(slot, 'PATCH', '/v1/moderation/settings', SETTINGS);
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
