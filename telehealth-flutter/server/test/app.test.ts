import assert from 'node:assert/strict';
import { test } from 'node:test';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.CLINICIAN_PASSCODE = 'clinician passcode for tests';

const { ApiError } = await import('@purpleume/server');
const { app, setRest } = await import('../lib/app.ts');
const { MemoryKv, setKv } = await import('../lib/kv.ts');

const closed: string[] = [];
let closeFails: Error | null = null;
setRest({
  rooms: {
    close: async (room: string) => {
      if (closeFails) throw closeFails;
      closed.push(room);
    },
  },
} as never);

function call(method: string, path: string, session?: string, body?: unknown): Promise<Response> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (session) headers.authorization = `Bearer ${session}`;
  return app(new Request(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
}

function claims(token: string): Record<string, any> {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
}

async function clinician(): Promise<string> {
  const res = await call('POST', '/api/clinic/sign-in', undefined, { passcode: 'clinician passcode for tests' });
  assert.equal(res.status, 200);
  return (await res.json()).session;
}

test('GET /healthz answers 200', async () => {
  assert.equal((await app(new Request('http://localhost/healthz'))).status, 200);
});

test('the clinic needs the passcode', async () => {
  setKv(new MemoryKv());
  assert.equal((await call('POST', '/api/clinic/sign-in', undefined, { passcode: 'wrong' })).status, 403);
  assert.equal((await call('GET', '/api/clinic/visits')).status, 401);
  assert.equal((await call('POST', '/api/clinic/visits', 'forged.session')).status, 401);
});

test('the whole visit: check-in, waiting, no token before Admit, the token after, End visit', async () => {
  setKv(new MemoryKv());
  closed.length = 0;
  const doc = await clinician();
  const created = await call('POST', '/api/clinic/visits', doc);
  assert.equal(created.status, 201);
  const visit = await created.json();
  assert.equal(visit.status, 'open');

  // The patient checks in and gets a session; the server made the identity.
  const checkIn = await call('POST', `/api/visits/${visit.id}/check-in`, undefined, { name: ' Ada ' });
  assert.equal(checkIn.status, 200);
  const { session, status } = await checkIn.json();
  assert.equal(status, 'waiting');

  // The clinician sees the patient waiting, but not the patient's identity.
  const list = await (await call('GET', '/api/clinic/visits', doc)).json();
  assert.equal(list.visits[0].status, 'waiting');
  assert.equal(list.visits[0].name, 'Ada');
  assert.equal(list.visits[0].patient, undefined);

  // The waiting room: no token yet.
  const early = await call('POST', `/api/visits/${visit.id}/token`, session);
  assert.equal(early.status, 403);
  assert.equal((await (await call('GET', `/api/visits/${visit.id}/status`, session)).json()).status, 'waiting');

  assert.equal((await call('POST', `/api/clinic/visits/${visit.id}/admit`, doc)).status, 200);
  assert.equal((await (await call('GET', `/api/visits/${visit.id}/status`, session)).json()).status, 'admitted');
  const res = await call('POST', `/api/visits/${visit.id}/token`, session);
  assert.equal(res.status, 200);
  const c = claims((await res.json()).token);
  assert.equal(c.room, `visit-${visit.id}`);
  assert.match(c.sub, /^patient-/);
  assert.equal(c.name, 'Ada');
  assert.equal(c.exp - c.iat, 600);
  assert.doesNotMatch(JSON.stringify(c), /screen/);

  const docToken = claims((await (await call('POST', `/api/clinic/visits/${visit.id}/token`, doc)).json()).token);
  assert.equal(docToken.room, `visit-${visit.id}`);
  assert.equal(docToken.sub, 'clinician');

  assert.equal((await call('POST', `/api/clinic/visits/${visit.id}/end`, doc)).status, 200);
  assert.deepEqual(closed, [`visit-${visit.id}`]);
  assert.equal((await call('POST', `/api/visits/${visit.id}/token`, session)).status, 410);
  assert.equal((await call('POST', `/api/clinic/visits/${visit.id}/token`, doc)).status, 410);
});

test('a second patient with the same visit id is refused; the first may check in again', async () => {
  setKv(new MemoryKv());
  const doc = await clinician();
  const visit = await (await call('POST', '/api/clinic/visits', doc)).json();
  const first = await (await call('POST', `/api/visits/${visit.id}/check-in`, undefined, { name: 'Ada' })).json();
  assert.equal((await call('POST', `/api/visits/${visit.id}/check-in`, undefined, { name: 'Eve' })).status, 409);
  const again = await call('POST', `/api/visits/${visit.id}/check-in`, first.session, { name: 'Ada L.' });
  assert.equal(again.status, 200);
  // A session for another visit opens nothing here.
  const other = await (await call('POST', '/api/clinic/visits', doc)).json();
  assert.equal((await call('GET', `/api/visits/${other.id}/status`, first.session)).status, 401);
  assert.equal((await call('POST', `/api/visits/${other.id}/token`, first.session)).status, 401);
});

test('admit only a waiting visit; a made-up visit is 404; ending a room nobody joined is fine', async () => {
  setKv(new MemoryKv());
  const doc = await clinician();
  const visit = await (await call('POST', '/api/clinic/visits', doc)).json();
  assert.equal((await call('POST', `/api/clinic/visits/${visit.id}/admit`, doc)).status, 409);
  assert.equal((await call('POST', `/api/visits/${'0'.repeat(24)}/check-in`, undefined, { name: 'Ada' })).status, 404);
  closeFails = new ApiError({ status: 404, code: 'not_found', message: 'no such room' } as never);
  try {
    assert.equal((await call('POST', `/api/clinic/visits/${visit.id}/end`, doc)).status, 200);
  } finally {
    closeFails = null;
  }
});
