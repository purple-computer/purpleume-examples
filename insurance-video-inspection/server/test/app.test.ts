import assert from 'node:assert/strict';
import { test } from 'node:test';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.ADJUSTER_PASSCODE = 'adjuster passcode for tests';

const { app, cleanClaim } = await import('../lib/app.ts');
const { setRest } = await import('../lib/purpleume.ts');
const { seal } = await import('../lib/seal.ts');

const closed: string[] = [];
setRest({ rooms: { close: async (room: string) => void closed.push(room) } } as never);

function call(path: string, body?: unknown, session?: string): Promise<Response> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (session) headers.authorization = `Bearer ${session}`;
  return app(new Request(`https://claims.example${path}`, { method: 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body) }));
}
const claims = (token: string): Record<string, any> => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());

async function adjuster(): Promise<string> {
  return (await (await call('/api/adjuster/sign-in', { name: 'Ada', passcode: 'adjuster passcode for tests' })).json()).session;
}
async function newInspection(session: string): Promise<{ inspection: string; claim: string; appLink: string }> {
  return (await call('/api/inspections', { claim: 'clm-2026-0042' }, session)).json();
}

test('GET /healthz answers 200', async () => {
  assert.equal((await app(new Request('https://claims.example/healthz'))).status, 200);
});

test('claim numbers', () => {
  assert.equal(cleanClaim(' clm-2026-0042 '), 'CLM-2026-0042');
  assert.equal(cleanClaim('../etc'), '');
  assert.equal(cleanClaim('x'.repeat(33)), '');
  assert.equal(cleanClaim(42), '');
});

test('the adjuster signs in; only an adjuster makes inspections, with a link for the app', async () => {
  assert.equal((await call('/api/adjuster/sign-in', { name: 'Ada', passcode: 'not it, sorry' })).status, 403);
  assert.equal((await call('/api/inspections', { claim: 'CLM-1' })).status, 401);
  const a = await adjuster();
  assert.equal((await call('/api/inspections', { claim: 'no spaces please' }, a)).status, 400);
  const { inspection, claim, appLink } = await newInspection(a);
  assert.equal(claim, 'CLM-2026-0042');
  assert.equal(appLink, `videoinspection://inspection#${inspection}`);
});

test('both send camera and microphone in the same room; only the adjuster sends messages', async () => {
  const a = await adjuster();
  const { inspection } = await newInspection(a);
  const ac = claims((await (await call('/api/token', { inspection }, a)).json()).token);
  assert.match(ac.room, /^claim-clm-2026-0042-[0-9a-f]{12}$/);
  assert.deepEqual(ac.grants.sources, ['camera', 'microphone']);
  assert.equal(ac.grants.message, true);
  assert.equal(ac.metadata, '{"role":"adjuster"}');
  assert.equal(ac.maxResolution, '720p');

  const joined = await (await call('/api/inspections/join', { inspection })).json();
  assert.equal(joined.claim, 'CLM-2026-0042');
  const cc = claims((await (await call('/api/token', {}, joined.session)).json()).token);
  assert.equal(cc.room, ac.room);
  assert.match(cc.sub, /^customer-/);
  assert.equal(cc.name, 'Claim CLM-2026-0042');
  assert.deepEqual(cc.grants.sources, ['camera', 'microphone']);
  assert.equal(cc.grants.message, false);
  assert.equal(cc.maxResolution, '720p');
});

test('a changed or expired code, or a customer acting as the adjuster, gets nothing', async () => {
  const a = await adjuster();
  const { inspection } = await newInspection(a);
  assert.equal((await call('/api/inspections/join', { inspection: inspection.slice(0, -2) + 'AA' })).status, 404);
  const old = seal('inspection', { room: 'claim-x-000000000000', claim: 'X' }, 60, Date.now() - 120_000);
  assert.equal((await call('/api/inspections/join', { inspection: old })).status, 404);
  assert.equal((await call('/api/token', { inspection })).status, 401);
  const { session } = await (await call('/api/inspections/join', { inspection })).json();
  assert.equal((await call('/api/inspections', { claim: 'CLM-2' }, session)).status, 401);
  assert.equal((await call('/api/inspections/end', { inspection }, session)).status, 401);
});

test('the adjuster ends the inspection: the room is closed', async () => {
  const a = await adjuster();
  const { inspection } = await newInspection(a);
  const room = claims((await (await call('/api/token', { inspection }, a)).json()).token).room;
  assert.equal((await call('/api/inspections/end', { inspection }, a)).status, 200);
  assert.equal(closed.at(-1), room);
});
