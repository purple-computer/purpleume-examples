import { leftNote, message, spendingLimit } from './chat.service';

describe('chat.service helpers', () => {
  it('says the other person was removed only when the server removed them', () => {
    expect(leftNote('kicked')).toBe('The other person was removed.');
    expect(leftNote('banned')).toBe('The other person was removed.');
    expect(leftNote('moderation')).toBe('The other person was removed.');
    expect(leftNote('left')).toBe('The other person left.');
    expect(leftNote(undefined)).toBe('The other person left.');
  });

  it('turns errors into words and spots the spending limit', () => {
    expect(message(new Error('boom'))).toBe('boom');
    expect(spendingLimit(new Error('x'))).toBe(false);
  });
});
