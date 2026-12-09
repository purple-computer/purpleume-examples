// @vitest-environment node
import { describe, expect, test } from 'vitest';
import { decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.HOST_PASSCODE = 'host passcode for tests';
const party = await import('../api/party.js');
const token = await import('../api/token.js');
const { identityOf, inviteFor, partyOf, seatFor, allow, LIMIT } = await import('../api/_lib.js');

let n = 0;
function request(path, body, ip = `198.51.100.${++n % 250}`) {
  return new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  });
}
const VIDEO = 'https://videos.example.com/film.mp4';

describe('POST /api/party', () => {
  test('a host with the passcode gets an invite for a new room and the video', async () => {
    const res = await party.POST(request('/api/party', { passcode: 'host passcode for tests', video: VIDEO }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.room).toMatch(/^party-[0-9a-f]{12}$/);
    expect(partyOf(body.invite)).toEqual({ room: body.room, video: VIDEO });
  });

  test('a wrong passcode is refused', async () => {
    expect((await party.POST(request('/api/party', { passcode: 'nope', video: VIDEO }))).status).toBe(403);
    expect((await party.POST(request('/api/party', { video: VIDEO }))).status).toBe(403);
  });

  test('only https video URLs, or http on this computer', () => {
    expect(party.videoUrl(VIDEO)).toBe(VIDEO);
    expect(party.videoUrl('http://localhost:4149/clip.webm')).toBe('http://localhost:4149/clip.webm');
    expect(party.videoUrl('http://videos.example.com/film.mp4')).toBeNull();
    expect(party.videoUrl('javascript:alert(1)')).toBeNull();
    expect(party.videoUrl('not a url')).toBeNull();
    expect(party.videoUrl(42)).toBeNull();
  });
});

describe('POST /api/token', () => {
  const invite = inviteFor('party-0123456789ab', VIDEO);

  test('an invite gives a token for its room only, with the message grant and 720p', async () => {
    const res = await token.POST(request('/api/token', { invite, name: 'Ana' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    const { claims } = decodeToken(body.token);
    expect(claims.room).toBe('party-0123456789ab');
    expect(claims.name).toBe('Ana');
    expect(claims.sub).toBe(body.identity);
    expect(claims.grants).toEqual({ publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true });
    expect(claims.maxResolution).toBe('720p');
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(600);
    expect(body.video).toBe(VIDEO);
    expect(identityOf('party-0123456789ab', body.seat)).toBe(claims.sub);
  });

  test('a changed or made-up invite is refused', async () => {
    const [b, mac] = invite.split('.');
    const other = Buffer.from(JSON.stringify({ r: 'party-ffffffffffff', v: VIDEO })).toString('base64url');
    expect((await token.POST(request('/api/token', { invite: `${other}.${mac}`, name: 'Ana' }))).status).toBe(403);
    expect((await token.POST(request('/api/token', { invite: `${b}.x${mac}`, name: 'Ana' }))).status).toBe(403);
    expect((await token.POST(request('/api/token', { invite: 'abc', name: 'Ana' }))).status).toBe(403);
    expect((await token.POST(request('/api/token', { name: 'Ana' }))).status).toBe(403);
  });

  test('a seat brings back the same identity, in its own party only', async () => {
    const first = await (await token.POST(request('/api/token', { invite, name: 'Ana' }))).json();
    const again = await (await token.POST(request('/api/token', { invite, name: 'Ana', seat: first.seat }))).json();
    expect(decodeToken(again.token).claims.sub).toBe(first.identity);
    const elsewhere = inviteFor('party-aaaaaaaaaaaa', VIDEO);
    expect((await token.POST(request('/api/token', { invite: elsewhere, name: 'Ana', seat: first.seat }))).status).toBe(400);
    expect(identityOf('party-0123456789ab', seatFor('party-aaaaaaaaaaaa', first.identity))).toBeNull();
  });

  test('the name is checked', async () => {
    expect((await token.POST(request('/api/token', { invite, name: '' }))).status).toBe(400);
    expect((await token.POST(request('/api/token', { invite, name: 'x'.repeat(41) }))).status).toBe(400);
    expect((await token.POST(request('/api/token', { invite, name: 'a\nb' }))).status).toBe(400);
  });

  test('each IP address gets LIMIT requests a minute', () => {
    const t = 1_000_000;
    for (let i = 0; i < LIMIT; i++) expect(allow('192.0.2.78', t)).toBe(true);
    expect(allow('192.0.2.78', t)).toBe(false);
    expect(allow('192.0.2.78', t + 60_001)).toBe(true);
  });
});
