// @vitest-environment node
import { describe, expect, test } from 'vitest';
import { decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
const lib = await import('../api/_lib.js');
const lobbyFn = await import('../api/lobby.js');
const tokenFn = await import('../api/token.js');
const startFn = await import('../api/start.js');
const teamFn = await import('../api/team-token.js');
const reportFn = await import('../api/report.js');

// The REST API, faked: who is in the lobby, what was sent and removed.
const calls = [];
let inLobby = [];
lib.setRest({
  participants: {
    async *listAll(room) {
      calls.push(['list', room]);
      yield* inLobby.map((identity) => ({ identity }));
    },
    async remove(room, identity, params) {
      calls.push(['remove', room, identity, params]);
    },
  },
  rooms: {
    async sendMessage(room, request) {
      calls.push(['message', room, request]);
    },
  },
});

let n = 0;
function request(path, body) {
  return new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `198.51.100.${++n % 250}` },
    body: JSON.stringify(body),
  });
}
const call = async (fn, body) => {
  const res = await fn.POST(request('/x', body));
  return { status: res.status, body: await res.json() };
};

async function newLobby() {
  const { body } = await call(lobbyFn, {});
  return body;
}
async function enter(code, name) {
  return (await call(tokenFn, { code, name })).body;
}

describe('lobby and lobby token', () => {
  test('a lobby code gives a lobby token with camera, microphone and messages', async () => {
    const { code, lobby, hostKey } = await newLobby();
    expect(lib.lobbyOf(code)).toBe(lobby);
    expect(lib.isHost(lobby, hostKey)).toBe(true);
    const p = await enter(code, 'Ana');
    const { claims } = decodeToken(p.token);
    expect(claims.room).toBe(lobby);
    expect(claims.sub).toMatch(/^player-/);
    expect(claims.grants).toEqual({ publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true });
    expect(claims.maxResolution).toBe('720p');
  });

  test('a made-up code, a bad name and a seat of another lobby are refused', async () => {
    const { code } = await newLobby();
    const other = await newLobby();
    expect((await call(tokenFn, { code: 'lobby-00000000.' + 'x'.repeat(43), name: 'Ana' })).status).toBe(403);
    expect((await call(tokenFn, { code, name: '' })).status).toBe(400);
    const p = await enter(code, 'Ana');
    expect((await call(tokenFn, { code: other.code, name: 'Ana', seat: p.seat })).status).toBe(400);
    expect((await call(tokenFn, { code, name: 'Ana', seat: p.seat })).status).toBe(200);
  });
});

describe('starting the match', () => {
  test('only the host starts; the server lists the lobby, splits teams and posts the signed match', async () => {
    const { code, lobby, hostKey } = await newLobby();
    const host = await enter(code, 'Host');
    const guest = await enter(code, 'Guest');
    const third = await enter(code, 'Third');
    inLobby = [host.identity, guest.identity, third.identity, 'someone-else'];
    calls.length = 0;
    expect((await call(startFn, { code, seat: guest.seat, hostKey: 'nope' })).status).toBe(403);
    const res = await call(startFn, { code, seat: host.seat, hostKey });
    expect(res.status).toBe(200);
    const match = lib.matchOf(res.body.match);
    expect(match.lobby).toBe(lobby);
    expect(match.a).toEqual([host.identity, third.identity]);
    expect(match.b).toEqual([guest.identity]);
    const sent = calls.find((c) => c[0] === 'message');
    expect(sent[1]).toBe(lobby);
    expect(sent[2].topic).toBe('match');
    expect(JSON.parse(sent[2].payload)).toEqual({ match: res.body.match });

    // Each player gets an audio-only token for their own team's room.
    const t = await call(teamFn, { code, seat: guest.seat, match: res.body.match, name: 'Guest' });
    expect(t.status).toBe(200);
    const { claims } = decodeToken(t.body.token);
    expect(claims.room).toBe(`${lobby}-${match.id}-b`);
    expect(claims.maxResolution).toBe('audio');
    expect(claims.grants).toEqual({ publish: true, subscribe: true, sources: ['microphone'], message: false });
  });

  test('a match needs two players; a changed match or one of another lobby gives no team token', async () => {
    const { code, hostKey } = await newLobby();
    const host = await enter(code, 'Host');
    inLobby = [host.identity];
    expect((await call(startFn, { code, seat: host.seat, hostKey })).status).toBe(409);
    const other = await newLobby();
    const forged = lib.signMatch({ lobby: 'lobby-ffffffff', id: 'x', a: [host.identity], b: [] });
    expect((await call(teamFn, { code, seat: host.seat, match: forged })).status).toBe(403);
    const fine = lib.signMatch({ lobby: lib.lobbyOf(code), id: 'abc', a: [], b: [] });
    expect((await call(teamFn, { code, seat: host.seat, match: fine })).status).toBe(403); // not in it
    expect((await call(teamFn, { code, seat: host.seat, match: fine.replace(/.$/, (last) => ('ABCD'.includes(last) ? 'w' : 'A')) })).status).toBe(403);
    expect((await call(teamFn, { code: other.code, seat: host.seat, match: fine })).status).toBe(403);
  });
});

describe('reports', () => {
  test('a report from a player is recorded; from the host it removes with ban, and the seat gets no new token', async () => {
    const { code, lobby, hostKey } = await newLobby();
    const host = await enter(code, 'Host');
    const guest = await enter(code, 'Guest');
    calls.length = 0;
    const fromGuest = await call(reportFn, { code, seat: guest.seat, target: host.identity });
    expect(fromGuest.body).toEqual({ removed: false, reported: true });
    expect(calls).toEqual([]);
    const fromHost = await call(reportFn, { code, seat: host.seat, target: guest.identity, hostKey });
    expect(fromHost.body.removed).toBe(true);
    expect(calls).toEqual([['remove', lobby, guest.identity, { ban: true }]]);
    expect((await call(tokenFn, { code, name: 'Guest', seat: guest.seat })).status).toBe(403);
  });

  test('yourself, or something that is not a player, cannot be reported', async () => {
    const { code } = await newLobby();
    const p = await enter(code, 'Ana');
    expect((await call(reportFn, { code, seat: p.seat, target: p.identity })).status).toBe(400);
    expect((await call(reportFn, { code, seat: p.seat, target: '../x' })).status).toBe(400);
    expect((await call(reportFn, { code, seat: 'bad', target: p.identity })).status).toBe(403);
  });
});

test('teams take turns in join order', () => {
  expect(lib.splitTeams(['p1', 'p2', 'p3', 'p4', 'p5'])).toEqual({ a: ['p1', 'p3', 'p5'], b: ['p2', 'p4'] });
});
