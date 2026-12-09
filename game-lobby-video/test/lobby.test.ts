import { describe, expect, test } from 'vitest';

import { canStart, decode, encode, matchFromServer, NEW_PLAYER } from '../src/lobby';

describe('lobby messages', () => {
  test('a player state goes out whole and comes back', () => {
    expect(decode(encode({ t: 'state', character: 'Mage', ready: true }))).toEqual({ t: 'state', character: 'Mage', ready: true });
    expect(decode(encode({ t: 'hello' }))).toEqual({ t: 'hello' });
  });

  test('unknown characters and malformed messages are ignored; ready without a character is not ready', () => {
    expect(decode('{"t":"state","character":"Dragon","ready":true}')).toBeNull();
    expect(decode('{"t":"state","character":"Mage"}')).toBeNull();
    expect(decode('garbage')).toBeNull();
    expect(decode('{"t":"state","character":null,"ready":true}')).toEqual({ t: 'state', character: null, ready: false });
  });
});

describe('starting', () => {
  test('two players or more, every one of them ready', () => {
    const ready = { character: 'Knight' as const, ready: true };
    expect(canStart(['a'], new Map([['a', ready]]))).toBe(false);
    expect(canStart(['a', 'b'], new Map([['a', ready]]))).toBe(false);
    expect(canStart(['a', 'b'], new Map([['a', ready], ['b', NEW_PLAYER]]))).toBe(false);
    expect(canStart(['a', 'b'], new Map([['a', ready], ['b', ready]]))).toBe(true);
  });

  test('the match counts only when it comes from the server, without a sender', () => {
    expect(matchFromServer('{"match":"abc.def"}', false)).toBe('abc.def');
    expect(matchFromServer('{"match":"abc.def"}', true)).toBeNull();
    expect(matchFromServer('nope', false)).toBeNull();
  });
});
