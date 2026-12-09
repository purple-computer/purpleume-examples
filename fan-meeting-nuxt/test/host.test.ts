import { describe, expect, test } from 'vitest';

import { isHostValue, signIn } from '../server/lib/host';
import { cleanText } from '../server/lib/text';

const PASSCODE = 'correct-horse-battery';

describe('host sign-in', () => {
  test('only the passcode gives a cookie, and the cookie expires', () => {
    expect(signIn(PASSCODE, 'nope')).toBeNull();
    expect(signIn(PASSCODE, undefined)).toBeNull();
    const value = signIn(PASSCODE, PASSCODE, 0)!;
    expect(isHostValue(PASSCODE, value, 1000)).toBe(true);
    expect(isHostValue(PASSCODE, value, 13 * 3600 * 1000)).toBe(false);
    expect(isHostValue('another-passcode-here', value, 1000)).toBe(false);
    expect(isHostValue(PASSCODE, value.replace(/.$/, (last) => ('ABCD'.includes(last) ? 'w' : 'A')), 1000)).toBe(false);
  });

  test('names are one clean line', () => {
    expect(cleanText('  Ana\u0000\n Lee ', 30)).toBe('Ana Lee');
    expect(cleanText(42, 30)).toBe('');
  });
});
