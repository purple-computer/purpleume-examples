import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { attendee, fakeRest, freshKv, request, speaker, staff } from './helpers';
import { POST as announce } from '../app/api/announce/route';
import { GET as hall } from '../app/api/hall/route';

beforeEach(() => void freshKv());

test('a speaker announces to the stage and every open booth, skipping rooms that are not open', async () => {
  const { sent } = fakeRest({ 'devconf-test-stage': 20, 'devconf-test-booth-datapipe': 3, 'devconf-test-booth-acme-cloud': 1, 'another-app-room': 2 }, ['devconf-test-booth-acme-cloud']);
  const res = await announce(request('/api/announce', speaker, { text: '  Next talk in 5 minutes  ' }));
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).sent, ['devconf-test-stage', 'devconf-test-booth-datapipe']);
  assert.deepEqual(sent.map((s) => [s.room, s.topic]), [['devconf-test-stage', 'announce'], ['devconf-test-booth-datapipe', 'announce']]);
  assert.equal(JSON.parse(sent[0].payload).text, 'Next talk in 5 minutes');
});

test('only speakers announce, and only with text', async () => {
  const { sent } = fakeRest({ 'devconf-test-stage': 2 });
  assert.equal((await announce(request('/api/announce', attendee, { text: 'hi' }))).status, 403);
  assert.equal((await announce(request('/api/announce', staff, { text: 'hi' }))).status, 403);
  assert.equal((await announce(request('/api/announce', null, { text: 'hi' }))).status, 401);
  assert.equal((await announce(request('/api/announce', speaker, { text: ' ' }))).status, 400);
  assert.deepEqual(sent, []);
});

test('the hall shows how many are in each booth and on stage', async () => {
  fakeRest({ 'devconf-test-stage': 7, 'devconf-test-booth-datapipe': 3 });
  const body = await (await hall(request('/api/hall', attendee, undefined, 'GET'))).json();
  assert.equal(body.stage, 7);
  assert.deepEqual(body.booths.map((b: { id: string; inside: number }) => [b.id, b.inside]), [['acme-cloud', 0], ['datapipe', 3], ['devtools-co', 0]]);
  assert.equal((await hall(request('/api/hall', null, undefined, 'GET'))).status, 401);
});
