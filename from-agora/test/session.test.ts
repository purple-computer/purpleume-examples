import { afterEach, describe, expect, test, vi } from 'vitest';

import { changeRole, join, tokenSource } from '../src/session';

const posts: unknown[] = [];
let answer = (body: { role: string }) => ({ token: `token-${posts.length}`, identity: 'uid-42', role: body.role, seat: 'uid-42.mac' });
vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
  const body = JSON.parse(init.body);
  posts.push(body);
  return new Response(JSON.stringify(answer(body)), { status: 200 });
});
afterEach(() => {
  posts.length = 0;
});

describe('session', () => {
  test('a role change asks for a token for the same seat, with the passcode', async () => {
    const s = await join('Friday Live', 'Ken', 'audience');
    expect(posts[0]).toEqual({ channel: 'Friday Live', name: 'Ken', role: 'audience' });
    const host = await changeRole(s, 'host', 'secret');
    expect(posts[1]).toEqual({ channel: 'Friday Live', name: 'Ken', role: 'host', passcode: 'secret', seat: 'uid-42.mac' });
    expect(host).toMatchObject({ identity: 'uid-42', role: 'host', firstToken: 'token-2' });
  });

  test('getToken: the join token once, then a fresh one for the same seat and role', async () => {
    const s = await join('live', 'Ken', 'audience');
    const get = tokenSource(s);
    expect(await get()).toBe('token-1');
    expect(await get()).toBe('token-2');
    expect(posts[1]).toMatchObject({ role: 'audience', seat: 'uid-42.mac' });
  });

  test('the server message comes through', async () => {
    answer = () => ({ error: 'wrong host passcode' }) as never;
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ error: 'wrong host passcode' }), { status: 403 }));
    await expect(join('live', 'Ken', 'host', 'bad')).rejects.toThrow('wrong host passcode');
  });
});
