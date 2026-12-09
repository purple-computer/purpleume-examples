import { handle, json } from '@/lib/http';
import { floor, type Floor } from '@/lib/office';
import { person } from '@/lib/session';

// Every open floor plan asks every few seconds: one answer is shared for two
// seconds, so the REST API is asked at most that often by this instance.
const g = globalThis as typeof globalThis & { officeFloor?: { at: number; data: Promise<Floor> } };

// GET /api/floor: every team room and who is in it.
export async function GET(request: Request) {
  return handle(async () => {
    if (!person(request)) return json({ error: 'sign in first' }, 401);
    if (!g.officeFloor || Date.now() - g.officeFloor.at > 2000) {
      g.officeFloor = { at: Date.now(), data: floor() };
      g.officeFloor.data.catch(() => (g.officeFloor = undefined));
    }
    return json({ teams: await g.officeFloor.data });
  });
}
