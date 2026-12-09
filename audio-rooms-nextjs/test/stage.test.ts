import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError } from '@purpleume/server';

import './helpers';
import { inviteToStage, liveTalks, moveToAudience, recap, removeListener, setRest, setSpeakerMuted, type Rest } from '../lib/purpleume';
import { parseStageMessage, raisedHands, roleOf, sendWithRetry, split, topicOf } from '../lib/stage';
import { idOfRoom, isInvite } from '../lib/talks';

test('roles and the topic come from the metadata', () => {
  assert.equal(roleOf('{"role":"host","topic":"Jazz"}'), 'host');
  assert.equal(roleOf('{"role":"speaker"}'), 'speaker');
  assert.equal(roleOf(undefined), 'listener');
  assert.equal(roleOf('not json'), 'listener');
  assert.equal(topicOf('{"role":"host","topic":"Jazz"}'), 'Jazz');
  const people = [{ metadata: '{"role":"host"}' }, { metadata: '{"role":"listener"}' }, { metadata: '{"role":"speaker"}' }];
  const { stage, audience } = split(people);
  assert.equal(stage.length, 2);
  assert.equal(audience.length, 1);
});

test('stage messages and raised hands', () => {
  assert.deepEqual(parseStageMessage('{"type":"invite","invite":"x"}'), { type: 'invite', invite: 'x' });
  assert.deepEqual(parseStageMessage('{"type":"audience"}'), { type: 'audience' });
  assert.equal(parseStageMessage('{"type":"other"}'), null);
  const events = [
    { identity: 'a', sid: 'pa1', payload: 'up' },
    { identity: 'b', sid: 'pb1', payload: 'up' },
    { identity: 'a', sid: 'pa1', payload: 'down' },
    { identity: 'c', sid: 'pc1', payload: 'up' },
  ];
  assert.deepEqual(raisedHands(events, new Map([['a', 'pa1'], ['b', 'pb1']])), ['b']);
  // c came back with a new connection: the hand of the old one does not count.
  assert.deepEqual(raisedHands(events, new Map([['c', 'pc2']])), []);
});

test('a message refused with not_connected is sent again', async () => {
  let n = 0;
  assert.equal(await sendWithRetry(async () => (++n < 2 ? Promise.reject(Object.assign(new Error('x'), { code: 'not_connected' })) : 'ok'), 6, 1), 'ok');
});

function fake(calls: unknown[][]): Rest {
  const room = 'talk-abcdefghij';
  return {
    rooms: {
      listAll: async function* () {
        yield { name: room, region: 'global', sid: 'RM1', createdAt: '', participantCount: 3, moderated: false };
        yield { name: 'meet-other', region: 'global', sid: 'RM2', createdAt: '', participantCount: 1, moderated: false };
      },
      sendMessage: async (...args: unknown[]) => void calls.push(['message', ...args]),
    },
    participants: {
      list: async () => ({
        data: [
          { sid: '1', identity: 'host', name: 'Host', metadata: '{"role":"host","topic":"Jazz"}', joinedAt: '', tracks: [] },
          { sid: '2', identity: 'l-1', name: 'Kim', metadata: '{"role":"speaker"}', joinedAt: '', tracks: [] },
          { sid: '3', identity: 'l-2', name: 'Lee', metadata: '{"role":"listener"}', joinedAt: '', tracks: [] },
        ],
        nextCursor: null,
      }),
      mute: async (...args: unknown[]) => {
        calls.push(['mute', ...args]);
        if ((args[2] as { muted: boolean }).muted === false && args[1] === 'l-9') throw new ApiError({ code: 'not_found', message: 'x', status: 404 });
      },
      remove: async (...args: unknown[]) => void calls.push(['remove', ...args]),
    },
    events: {
      listAll: async function* (p?: { type?: string }) {
        if (p?.type === 'participant.joined') {
          yield { id: 'e1', type: 'participant.joined', created: 100, region: 'global', project: 'p', apiVersion: '1', data: { room: { name: room, sid: 'RM0' }, participant: { sid: '1', identity: 'host', metadata: '{"role":"host","topic":"Blues"}' } } };
        } else {
          yield { id: 'e2', type: 'room.finished', created: 4000, region: 'global', project: 'p', apiVersion: '1', data: { room: { name: room, sid: 'RM0' }, usage: { durationSeconds: 1800, peakParticipants: 12 } } };
          yield { id: 'e3', type: 'room.finished', created: 5000, region: 'global', project: 'p', apiVersion: '1', data: { room: { name: 'meet-x', sid: 'RM9' } } };
        }
      },
    },
  } as unknown as Rest;
}

test('live talks: rooms of this app with the topic and the stage', async () => {
  setRest(fake([]));
  assert.deepEqual(await liveTalks(), [{ id: idOfRoom('talk-abcdefghij'), topic: 'Jazz', speakers: ['Host', 'Kim'], listeners: 1 }]);
});

test('the recap joins room.finished with the topic of the host', async () => {
  setRest(fake([]));
  assert.deepEqual(await recap(), [{ room: 'talk-abcdefghij', topic: 'Blues', endedAt: 4_000_000, minutes: 30, peak: 12 }]);
});

test("the host's actions: the invitation lifts a server mute, the audience is muted by the server", async () => {
  const calls: unknown[][] = [];
  setRest(fake(calls));
  await inviteToStage('talk-abcdefghij', 'l-9');
  assert.deepEqual(calls[0], ['mute', 'talk-abcdefghij', 'l-9', { muted: false, sources: ['microphone'] }]);
  const [, room, msg] = calls[1] as [string, string, { topic: string; payload: string; to: string[] }];
  assert.equal(room, 'talk-abcdefghij');
  assert.equal(msg.topic, 'stage');
  assert.deepEqual(msg.to, ['l-9']);
  const parsed = parseStageMessage(msg.payload);
  assert.ok(parsed?.type === 'invite' && isInvite('talk-abcdefghij', 'l-9', parsed.invite));

  calls.length = 0;
  await moveToAudience('talk-abcdefghij', 'l-1');
  await setSpeakerMuted('talk-abcdefghij', 'l-1', false);
  await removeListener('talk-abcdefghij', 'l-2', true);
  assert.deepEqual(calls, [
    ['mute', 'talk-abcdefghij', 'l-1', { muted: true, sources: ['microphone'] }],
    ['message', 'talk-abcdefghij', { topic: 'stage', payload: '{"type":"audience"}', to: ['l-1'] }],
    ['mute', 'talk-abcdefghij', 'l-1', { muted: false, sources: ['microphone'] }],
    ['remove', 'talk-abcdefghij', 'l-2', { ban: true }],
  ]);
});
