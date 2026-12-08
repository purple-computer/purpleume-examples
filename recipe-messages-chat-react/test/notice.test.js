// @vitest-environment node
import { describe, expect, test } from 'vitest';

import { postNotice, CHAT_TOPIC } from '../scripts/notice.mjs';

function fakeClient() {
  const calls = [];
  return { calls, rooms: { async sendMessage(room, request) { calls.push({ room, request }); } } };
}

describe('scripts/notice.mjs', () => {
  test('sends the notice on the chat topic to the whole room', async () => {
    const client = fakeClient();
    await postNotice(client, 'standup', '  The recording starts in one minute ');
    expect(client.calls).toEqual([{ room: 'standup', request: { payload: 'The recording starts in one minute', topic: CHAT_TOPIC } }]);
  });

  test('refuses a bad room, an empty notice and one over 4096 bytes', async () => {
    const client = fakeClient();
    await expect(postNotice(client, '../x', 'hi')).rejects.toThrow(/room/);
    await expect(postNotice(client, 'standup', '   ')).rejects.toThrow(/empty/);
    await expect(postNotice(client, 'standup', 'あ'.repeat(1400))).rejects.toThrow(/4096/);
    expect(client.calls).toEqual([]);
  });
});
