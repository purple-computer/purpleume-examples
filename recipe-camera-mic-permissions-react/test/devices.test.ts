// @vitest-environment node
import { describe, expect, test, vi } from 'vitest';

import { advice, checkDevices, classify, joinLabel, readPermission } from '../src/devices';

const fail = (name: string) => Object.assign(new Error(name), { name });
const track = (kind: string) => ({ kind, stop: vi.fn() }) as unknown as MediaStreamTrack;
const stream = (...tracks: MediaStreamTrack[]) => ({ getTracks: () => tracks }) as unknown as MediaStream;
const makeStream = (tracks: MediaStreamTrack[]) => stream(...tracks);

/** getUserMedia that answers by what is asked: `both`, `audio` or `video`. */
function devices(answers: Record<'both' | 'audio' | 'video', Error | 'ok'>) {
  return {
    getUserMedia: vi.fn(async (c: MediaStreamConstraints) => {
      const key = c.audio && c.video ? 'both' : c.audio ? 'audio' : 'video';
      const a = answers[key];
      if (a !== 'ok') throw a;
      return stream(...(key === 'both' ? [track('audio'), track('video')] : [track(key)]));
    }),
  };
}

describe('classify', () => {
  test('browser errors and SDK codes', () => {
    expect(classify(fail('NotAllowedError'))).toBe('denied');
    expect(classify({ code: 'device_permission_denied' })).toBe('denied');
    expect(classify(fail('NotFoundError'))).toBe('missing');
    expect(classify({ code: 'device_not_found' })).toBe('missing');
    expect(classify(fail('NotReadableError'))).toBe('busy');
    expect(classify({ code: 'device_in_use' })).toBe('busy');
    expect(classify(fail('TypeError'))).toBe('failed');
    expect(classify(null)).toBe('failed');
  });
});

describe('checkDevices', () => {
  test('one request when both work', async () => {
    const md = devices({ both: 'ok', audio: 'ok', video: 'ok' });
    const r = await checkDevices(md, async () => 'unknown', makeStream);
    expect(r).toMatchObject({ camera: 'ok', microphone: 'ok' });
    expect(md.getUserMedia).toHaveBeenCalledTimes(1);
  });

  test('no camera: the microphone alone still works', async () => {
    const md = devices({ both: fail('NotFoundError'), audio: 'ok', video: fail('NotFoundError') });
    const r = await checkDevices(md, async () => 'unknown', makeStream);
    expect(r).toMatchObject({ camera: 'missing', microphone: 'ok' });
    expect(r.stream?.getTracks().map((t) => t.kind)).toEqual(['audio']);
  });

  test('camera held by another app', async () => {
    const md = devices({ both: fail('NotReadableError'), audio: 'ok', video: fail('NotReadableError') });
    expect(await checkDevices(md, async () => 'unknown', makeStream)).toMatchObject({ camera: 'busy', microphone: 'ok' });
  });

  test('blocked, and the browser does not say which: no second request', async () => {
    const md = devices({ both: fail('NotAllowedError'), audio: 'ok', video: 'ok' });
    const r = await checkDevices(md, async () => 'unknown', makeStream);
    expect(r).toEqual({ camera: 'denied', microphone: 'denied', stream: null });
    expect(md.getUserMedia).toHaveBeenCalledTimes(1);
  });

  test('only the camera blocked in the site settings: the microphone is asked for alone', async () => {
    const md = devices({ both: fail('NotAllowedError'), audio: 'ok', video: fail('NotAllowedError') });
    const r = await checkDevices(md, async (d) => (d === 'camera' ? 'denied' : 'granted'), makeStream);
    expect(r).toMatchObject({ camera: 'denied', microphone: 'ok' });
    expect(md.getUserMedia).toHaveBeenCalledTimes(2);
    expect(md.getUserMedia).toHaveBeenLastCalledWith({ audio: true });
  });
});

describe('words', () => {
  test('advice per outcome', () => {
    expect(advice('camera', 'ok')).toBeNull();
    expect(advice('camera', 'denied')).toMatch(/address bar/);
    expect(advice('microphone', 'missing')).toMatch(/No microphone/);
    expect(advice('camera', 'busy')).toMatch(/another app/);
    expect(advice('camera', 'failed', 'boom')).toMatch(/boom/);
  });

  test('the join button says what you will send', () => {
    expect(joinLabel({ camera: 'ok', microphone: 'ok' })).toBe('Join');
    expect(joinLabel({ camera: 'denied', microphone: 'ok' })).toBe('Join with microphone only');
    expect(joinLabel({ camera: 'ok', microphone: 'missing' })).toBe('Join with camera only');
    expect(joinLabel({ camera: 'denied', microphone: 'denied' })).toBe('Join to watch and listen');
  });

  test('readPermission: unknown when the browser does not answer', async () => {
    expect(await readPermission('camera', { query: async () => ({ state: 'granted' }) })).toBe('granted');
    expect(await readPermission('camera', { query: async () => Promise.reject(new TypeError('camera')) })).toBe('unknown');
    expect(await readPermission('camera', undefined)).toBe('unknown');
  });
});
