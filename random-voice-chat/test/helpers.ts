// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;

import { MemoryStore } from '../lib/memory-store';
import { setRest, type Rest } from '../lib/purpleume';
import { setStore } from '../lib/server';

export function freshStore(): MemoryStore {
  const s = new MemoryStore();
  setStore(s);
  return s;
}

/** A POST with the device cookie of `device` (or none), from an IP address. */
export function request(path: string, device: string | null, ip = ''): Request {
  const headers: Record<string, string> = {};
  if (device) headers.cookie = `random-voice-device=${device}`;
  if (ip) headers['x-forwarded-for'] = ip;
  return new Request(`http://localhost${path}`, { method: 'POST', headers });
}

export const DEVICE_A = 'd-00000000-0000-4000-8000-00000000000a';
export const DEVICE_B = 'd-00000000-0000-4000-8000-00000000000b';
export const DEVICE_C = 'd-00000000-0000-4000-8000-00000000000c';

export function fakeRest(fail?: string): { removed: unknown[][] } {
  const removed: unknown[][] = [];
  setRest({
    participants: {
      remove: async (...args: unknown[]) => {
        removed.push(args);
        if (fail) throw Object.assign(new Error(fail), { code: fail });
      },
    },
  } as unknown as Rest);
  return { removed };
}
