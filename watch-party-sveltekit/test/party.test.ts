import { describe, expect, test } from 'vitest';

import { AccessToken, decodeToken } from '@purpleume/server';

import { allow, identityOf, inviteFor, issue, LIMIT, partyOf, passcodeOk, startParty, videoUrl } from '../src/lib/server/party.ts';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
const SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
const OTHER = `pum_sk_01JZ0000000000000000000000_${'b'.repeat(43)}`;
const PASSCODE = 'host passcode 1234';
const tokens = new AccessToken({ apiSecret: SECRET });
const FILM = 'https://media.example.com/film.mp4';

function newParty() {
  const r = startParty(SECRET, PASSCODE, { passcode: PASSCODE, video: FILM });
  if (!('invite' in r.body)) throw new Error(r.body.error);
  return r.body;
}

describe('startParty (POST /api/party)', () => {
  test('a host gets a new room and an invite that carries it with the video', () => {
    const a = newParty();
    expect(a.room).toMatch(/^party-[0-9a-f]{12}$/);
    expect(partyOf(SECRET, a.invite)).toEqual({ room: a.room, video: FILM });
    expect(newParty().room).not.toBe(a.room);
  });

  test('a wrong or missing passcode, or a passcode setting under 12 characters, is refused', () => {
    expect(startParty(SECRET, PASSCODE, { passcode: 'nope', video: FILM }).status).toBe(403);
    expect(startParty(SECRET, PASSCODE, { video: FILM }).status).toBe(403);
    expect(passcodeOk(SECRET, 'short', 'short')).toBe(false);
  });

  test('the video must be https, or http on this computer', () => {
    expect(startParty(SECRET, PASSCODE, { passcode: PASSCODE, video: 'ftp://x/y.mp4' }).status).toBe(400);
    expect(videoUrl('http://example.com/a.mp4')).toBeNull();
    expect(videoUrl('javascript:alert(1)')).toBeNull();
    expect(videoUrl('http://localhost:8000/a.mp4')).toBe('http://localhost:8000/a.mp4');
  });
});

describe('invites', () => {
  test('a changed, foreign or malformed invite is not a party', () => {
    const { invite } = newParty();
    const [body, mac] = invite.split('.');
    const other = Buffer.from(JSON.stringify({ r: 'party-000000000000', v: FILM })).toString('base64url');
    expect(partyOf(SECRET, `${other}.${mac}`)).toBeNull();
    expect(partyOf(OTHER, invite)).toBeNull();
    expect(partyOf(SECRET, `${body}.${mac}.x`)).toBeNull();
    expect(partyOf(SECRET, 'x'.repeat(5000))).toBeNull();
    expect(partyOf(SECRET, inviteFor(SECRET, 'party-1', FILM))).toEqual({ room: 'party-1', video: FILM });
  });
});

describe('issue (POST /api/token)', () => {
  test('a token for the room of the invite only, with the message grant and 720p', () => {
    const party = newParty();
    const r = issue(tokens, SECRET, { invite: party.invite, name: 'Ana' });
    expect(r.status).toBe(200);
    if (!('token' in r.body)) throw new Error(r.body.error);
    expect(r.body).toMatchObject({ room: party.room, video: FILM });
    const { claims } = decodeToken(r.body.token);
    expect(claims.room).toBe(party.room);
    expect(claims.name).toBe('Ana');
    expect(claims.sub).toMatch(/^guest-[0-9a-f-]{36}$/);
    expect(claims.grants).toMatchObject({ publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true });
    expect(claims.maxResolution).toBe('720p');
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(600);
  });

  test('without a valid invite there is no token; a name is required', () => {
    expect(issue(tokens, SECRET, { name: 'Ana' }).status).toBe(403);
    expect(issue(tokens, SECRET, { invite: newParty().invite.replace(/.$/, (last) => ('ABCD'.includes(last) ? 'w' : 'A')), name: 'Ana' }).status).toBe(403);
    expect(issue(tokens, SECRET, { invite: newParty().invite, name: '' }).status).toBe(400);
    expect(issue(tokens, SECRET, { invite: newParty().invite, name: 'x'.repeat(41) }).status).toBe(400);
  });

  test('a seat brings back the same identity, in its own party only', () => {
    const a = newParty();
    const first = issue(tokens, SECRET, { invite: a.invite, name: 'Ana' }).body as { seat: string; identity: string };
    const again = issue(tokens, SECRET, { invite: a.invite, name: 'Ana', seat: first.seat }).body as { token: string };
    expect(decodeToken(again.token).claims.sub).toBe(first.identity);
    expect(identityOf(SECRET, a.room, first.seat)).toBe(first.identity);
    expect(issue(tokens, SECRET, { invite: newParty().invite, name: 'Ana', seat: first.seat }).status).toBe(400);
    expect(issue(tokens, SECRET, { invite: a.invite, name: 'Ana', seat: 'guest-x.y' }).status).toBe(400);
  });
});

test('the request limit counts per address and starts again after a minute', () => {
  for (let i = 0; i < LIMIT; i++) expect(allow('192.0.2.7', 0)).toBe(true);
  expect(allow('192.0.2.7', 0)).toBe(false);
  expect(allow('192.0.2.8', 0)).toBe(true);
  expect(allow('192.0.2.7', 60_001)).toBe(true);
});
