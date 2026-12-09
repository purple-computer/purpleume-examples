// @vitest-environment node
import { afterEach, describe, expect, test, vi } from 'vitest';

process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;

// The REST client, recorded instead of sent.
const calls = vi.hoisted(() => ({ removed: [], fail: null }));
vi.mock('@purpleume/server', async (orig) => {
  const real = await orig();
  class PurpleumeClient {
    participants = {
      remove: async (room, identity, params) => {
        if (calls.fail) throw calls.fail;
        calls.removed.push({ room, identity, params });
      },
    };
  }
  return { ...real, PurpleumeClient };
});

const { POST } = await import('../api/eject.js');
const { ownerProofFor } = await import('../api/_lib.js');
const { ApiError } = await import('@purpleume/server');

afterEach(() => {
  calls.removed = [];
  calls.fail = null;
});

let n = 0;
const eject = async (body) => {
  const res = await POST(new Request('http://localhost/api/eject', { method: 'POST', headers: { 'x-forwarded-for': `203.0.113.${++n}` }, body: JSON.stringify(body) }));
  return { status: res.status, body: await res.json() };
};

describe('POST /api/eject', () => {
  test('the owner removes someone, without a ban (as Daily eject)', async () => {
    const r = await eject({ room: 'team', identity: 'user-owner', ownerProof: ownerProofFor('team', 'user-owner'), target: 'user-ben' });
    expect(r.status).toBe(200);
    expect(calls.removed).toEqual([{ room: 'team', identity: 'user-ben', params: undefined }]);
  });

  test('without the owner proof, or with a proof for another room or person, nothing happens', async () => {
    for (const body of [
      { room: 'team', identity: 'user-owner', target: 'user-ben' },
      { room: 'team', identity: 'user-owner', ownerProof: 'forged', target: 'user-ben' },
      { room: 'team', identity: 'user-owner', ownerProof: ownerProofFor('other', 'user-owner'), target: 'user-ben' },
      { room: 'team', identity: 'user-ben', ownerProof: ownerProofFor('team', 'user-owner'), target: 'user-carl' },
    ]) {
      expect((await eject(body)).status).toBe(403);
    }
    expect(calls.removed).toEqual([]);
  });

  test('bad input, yourself, and someone already gone', async () => {
    const proof = ownerProofFor('team', 'user-owner');
    expect((await eject({ room: 'a b', identity: 'user-owner', ownerProof: proof, target: 'x' })).status).toBe(400);
    expect((await eject({ room: 'team', identity: 'user-owner', ownerProof: proof })).status).toBe(400);
    expect((await eject({ room: 'team', identity: 'user-owner', ownerProof: proof, target: 'user-owner' })).status).toBe(400);
    calls.fail = new ApiError({ status: 404, code: 'not_found', message: 'No such participant.' });
    expect((await eject({ room: 'team', identity: 'user-owner', ownerProof: proof, target: 'user-gone' })).status).toBe(404);
  });
});
