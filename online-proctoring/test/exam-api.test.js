// @vitest-environment node
import { beforeEach, describe, expect, test, vi } from 'vitest';

process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
const start = await import('../api/start.js');
const remove = await import('../api/remove.js');
const { setRest } = await import('../api/_rest.js');
const { seatFor, attemptEnded } = await import('../api/_lib.js');

const EXAM = 'math-101';
const CANDIDATE = 'candidate-00000000-0000-4000-8000-00000000000a';
const OTHER = 'candidate-00000000-0000-4000-8000-00000000000c';
const PROCTOR = 'proctor-00000000-0000-4000-8000-00000000000b';

const track = (source, muted = false) => ({ sid: `tr_${source}`, kind: source === 'microphone' ? 'audio' : 'video', source, muted });
let room; // the participants the fake REST API returns
let calls;
let fail;
beforeEach(() => {
  room = [];
  calls = [];
  fail = undefined;
  vi.spyOn(console, 'log').mockImplementation(() => {});
  setRest({
    participants: {
      async *listAll(name) {
        calls.push(['listAll', name]);
        if (fail) throw Object.assign(new Error(fail), { code: fail });
        yield* room;
      },
      async remove(...args) {
        calls.push(['remove', ...args]);
        if (fail) throw Object.assign(new Error(fail), { code: fail });
      },
    },
  });
});

let n = 0;
function request(path, body) {
  return new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `203.0.113.${++n % 250}` },
    body: JSON.stringify(body),
  });
}

describe('missingTracks', () => {
  test('camera, microphone and screen, published and not muted', () => {
    expect(start.missingTracks({ tracks: [track('camera'), track('microphone'), track('screen')] })).toEqual([]);
    expect(start.missingTracks({ tracks: [track('camera'), track('microphone')] })).toEqual(['screen']);
    expect(start.missingTracks({ tracks: [track('camera', true), track('microphone'), track('screen')] })).toEqual(['camera']);
    expect(start.missingTracks(null)).toEqual(['camera', 'microphone', 'screen']);
  });
});

describe('POST /api/start', () => {
  test('the questions, when the room shows all three tracks of this candidate', async () => {
    room = [{ identity: CANDIDATE, tracks: [track('camera'), track('microphone'), track('screen')] }];
    const res = await start.POST(request('/api/start', { exam: EXAM, seat: seatFor(EXAM, CANDIDATE) }));
    expect(res.status).toBe(200);
    expect((await res.json()).questions).toHaveLength(start.QUESTIONS.length);
    expect(calls).toEqual([['listAll', EXAM]]);
  });

  test('409 with what is missing, also when only another candidate shares', async () => {
    room = [
      { identity: OTHER, tracks: [track('camera'), track('microphone'), track('screen')] },
      { identity: CANDIDATE, tracks: [track('camera'), track('microphone')] },
    ];
    const res = await start.POST(request('/api/start', { exam: EXAM, seat: seatFor(EXAM, CANDIDATE) }));
    expect(res.status).toBe(409);
    expect((await res.json()).missing).toEqual(['screen']);
  });

  test('409 when the candidate is not in the room, or the room is not open', async () => {
    expect((await start.POST(request('/api/start', { exam: EXAM, seat: seatFor(EXAM, CANDIDATE) }))).status).toBe(409);
    fail = 'not_found';
    expect((await start.POST(request('/api/start', { exam: EXAM, seat: seatFor(EXAM, CANDIDATE) }))).status).toBe(409);
  });

  test("a proctor's seat, a seat of another exam or no seat is refused", async () => {
    expect((await start.POST(request('/api/start', { exam: EXAM, seat: seatFor(EXAM, PROCTOR) }))).status).toBe(403);
    expect((await start.POST(request('/api/start', { exam: EXAM, seat: seatFor('other-exam', CANDIDATE) }))).status).toBe(403);
    expect((await start.POST(request('/api/start', { exam: EXAM }))).status).toBe(403);
    expect((await start.POST(request('/api/start', { exam: 'x', seat: seatFor(EXAM, CANDIDATE) }))).status).toBe(400);
    expect(calls).toEqual([]);
  });
});

describe('POST /api/remove', () => {
  test('the proctor removes a candidate with ban, and the attempt is ended', async () => {
    const res = await remove.POST(request('/api/remove', { exam: EXAM, seat: seatFor(EXAM, PROCTOR), identity: CANDIDATE, reason: 'Phone on the desk' }));
    expect(res.status).toBe(200);
    expect(calls).toEqual([['remove', EXAM, CANDIDATE, { ban: true }]]);
    expect(attemptEnded(CANDIDATE)).toBe(true);
  });

  test('only a proctor seat of this exam counts', async () => {
    expect((await remove.POST(request('/api/remove', { exam: EXAM, seat: seatFor(EXAM, OTHER), identity: CANDIDATE, reason: 'x' }))).status).toBe(403);
    expect((await remove.POST(request('/api/remove', { exam: EXAM, seat: seatFor('other-exam', PROCTOR), identity: CANDIDATE, reason: 'x' }))).status).toBe(403);
    expect((await remove.POST(request('/api/remove', { exam: EXAM, identity: CANDIDATE, reason: 'x' }))).status).toBe(403);
    expect(calls).toEqual([]);
  });

  test('the target must be a candidate, and a reason is required', async () => {
    const seat = seatFor(EXAM, PROCTOR);
    expect((await remove.POST(request('/api/remove', { exam: EXAM, seat, identity: PROCTOR, reason: 'x' }))).status).toBe(400);
    expect((await remove.POST(request('/api/remove', { exam: EXAM, seat, identity: 'someone', reason: 'x' }))).status).toBe(400);
    expect((await remove.POST(request('/api/remove', { exam: EXAM, seat, identity: OTHER, reason: '  ' }))).status).toBe(400);
    expect((await remove.POST(request('/api/remove', { exam: EXAM, seat, identity: OTHER, reason: 'x'.repeat(201) }))).status).toBe(400);
    expect(calls).toEqual([]);
  });

  test('a candidate who already left gives 404', async () => {
    fail = 'not_found';
    expect((await remove.POST(request('/api/remove', { exam: EXAM, seat: seatFor(EXAM, PROCTOR), identity: OTHER, reason: 'Left the camera' }))).status).toBe(404);
  });
});
