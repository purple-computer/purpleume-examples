import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { ana, fakeModelServer, fakeRest, freshLimits, request } from './helpers';
import { POST as assistant, PER_PERSON } from '../app/api/assistant/route';
import { FALLBACK, fit, transcript } from '../lib/assistant';
import { questionIn, type Answer } from '../lib/chat';

beforeEach(freshLimits);

test('a chat line asks the assistant only when it starts with the mention', () => {
  assert.equal(questionIn('@assistant what time is it in Tokyo?'), 'what time is it in Tokyo?');
  assert.equal(questionIn('  @Assistant, summarize please '), 'summarize please');
  assert.equal(questionIn('@assistant'), null);
  assert.equal(questionIn('@assistantfoo hi'), null);
  assert.equal(questionIn('hello @assistant'), null);
});

test('the model streams to the asker, and the finished answer goes to the room from the server', async () => {
  const model = await fakeModelServer(['Tokyo is ', 'nine hours ', 'ahead.']);
  process.env.OPENAI_BASE_URL = model.url;
  const { sent } = fakeRest();
  try {
    const context = [{ name: 'Bo', text: 'we meet at 5 in London' }];
    const res = await assistant(request('/api/assistant', ana, { id: 'q-1', question: 'what time is that in Tokyo?', context }));
    assert.equal(res.status, 200);
    assert.equal(await res.text(), 'Tokyo is nine hours ahead.');

    // First the typing notice, then the answer, both to the team room.
    assert.deepEqual(sent.map((m) => [m.room, m.topic]), [['team-test', 'assistant.typing'], ['team-test', 'assistant']]);
    const answer = JSON.parse(sent[1].payload) as Answer;
    assert.deepEqual(answer, { id: 'q-1', askedBy: 'Ana', question: 'what time is that in Tokyo?', text: 'Tokyo is nine hours ahead.' });

    // The model got the recent chat, the asker's name from the session, and the key.
    const body = model.requests[0].body;
    assert.equal(model.requests[0].auth, 'Bearer sk-test');
    assert.equal(body.model, 'stand-in-model');
    assert.equal(body.stream, true);
    assert.ok(body.max_tokens > 0);
    assert.match(JSON.stringify(body.messages), /Bo: we meet at 5 in London/);
    assert.match(JSON.stringify(body.messages), /Question from Ana: what time is that in Tokyo\?/);
  } finally {
    await model.close();
  }
});

test('when the model fails, the room gets a fallback answer instead of waiting', async () => {
  const model = await fakeModelServer([], 400);
  process.env.OPENAI_BASE_URL = model.url;
  const { sent } = fakeRest();
  try {
    const res = await assistant(request('/api/assistant', ana, { id: 'q-2', question: 'hello?' }));
    assert.equal(res.status, 200);
    await res.text();
    const answer = JSON.parse(sent.at(-1)!.payload) as Answer;
    assert.equal(answer.text, FALLBACK);
    assert.equal(answer.failed, true);
  } finally {
    await model.close();
  }
});

test('no session, or a bad request, does not reach the model', async () => {
  const { sent } = fakeRest();
  assert.equal((await assistant(request('/api/assistant', null, { id: 'q', question: 'hi' }))).status, 401);
  assert.equal((await assistant(request('/api/assistant', ana, { id: 'not ok!', question: 'hi' }))).status, 400);
  assert.equal((await assistant(request('/api/assistant', ana, { id: 'q', question: '   ' }))).status, 400);
  assert.equal(sent.length, 0);
});

test('questions are limited per person', async () => {
  const model = await fakeModelServer(['ok']);
  process.env.OPENAI_BASE_URL = model.url;
  fakeRest();
  try {
    for (let i = 0; i < PER_PERSON; i++) {
      const res = await assistant(request('/api/assistant', ana, { id: `q${i}`, question: 'again?' }));
      assert.equal(res.status, 200);
      await res.text();
    }
    assert.equal((await assistant(request('/api/assistant', ana, { id: 'qx', question: 'again?' }))).status, 429);
  } finally {
    await model.close();
  }
});

test('a long answer is cut to fit in a room message', () => {
  const payload = fit({ id: 'q', askedBy: 'Ana', question: 'q', text: 'é'.repeat(5000) });
  assert.ok(Buffer.byteLength(payload) <= 4000);
  assert.match((JSON.parse(payload) as Answer).text, /\.\.\.$/);
  assert.equal(transcript([], 'Ana', 'hi'), 'Question from Ana: hi');
});
