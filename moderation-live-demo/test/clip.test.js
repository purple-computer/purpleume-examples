// @vitest-environment node
import { describe, expect, test, vi } from 'vitest';

const { ffmpegArgs, clipToken } = await import('../clip.mjs');

describe('clip.mjs', () => {
  test('FFmpeg sends H.264 Constrained Baseline without B-frames and Opus over WHIP, with the token', () => {
    const args = ffmpegArgs({ file: 'clip.mp4', token: 'tok', whipUrl: 'https://example.test/whip' });
    const at = (flag) => args[args.indexOf(flag) + 1];
    expect(at('-i')).toBe('clip.mp4');
    expect(at('-stream_loop')).toBe('-1');
    expect(at('-c:v')).toBe('libx264');
    expect(at('-profile:v')).toBe('baseline');
    expect(at('-bf')).toBe('0');
    expect(at('-c:a')).toBe('libopus');
    expect(at('-f')).toBe('whip');
    expect(at('-authorization')).toBe('tok');
    expect(args.at(-1)).toBe('https://example.test/whip');
    expect(ffmpegArgs({ file: 'a', token: 't', whipUrl: 'u', loop: false })).not.toContain('-stream_loop');
  });

  test("the token comes from the demo server's clip request", async () => {
    const fetchImpl = vi.fn(async () => Response.json({ token: 'tok', identity: 'clip-1', whipUrl: 'u' }));
    const r = await clipToken({ serverUrl: 'http://localhost:3000', passcode: 'p', room: 'demo-1' }, fetchImpl);
    expect(r.token).toBe('tok');
    const [url, init] = fetchImpl.mock.calls[0];
    expect(String(url)).toBe('http://localhost:3000/api/token');
    expect(JSON.parse(init.body)).toEqual({ room: 'demo-1', passcode: 'p', clip: true });
  });

  test("the server's error is passed on", async () => {
    const fetchImpl = vi.fn(async () => Response.json({ error: 'wrong demo passcode' }, { status: 403 }));
    await expect(clipToken({ serverUrl: 'http://localhost:3000', passcode: 'p', room: 'demo-1' }, fetchImpl)).rejects.toThrow('wrong demo passcode');
  });
});
