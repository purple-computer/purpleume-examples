import { addRequest, finish, requestById, stayOf, visitorOf, type Visitor } from '@/lib/desk';
import { body, handle, json } from '@/lib/http';
import { clearCookieHeader, cookieHeader } from '@/lib/session';

type Params = { params: Promise<{ code: string }> };

// GET /api/guest/<code>/request: the hotel room of the code and where this
// browser's request is. The guest's page asks every few seconds.
export async function GET(request: Request, { params }: Params) {
  return handle(async () => {
    const { code } = await params;
    const stay = await stayOf(code);
    if (!stay) return json({ error: 'this code is not active: call the front desk from the room phone' }, 404);
    const visitor = visitorOf(request);
    const req = visitor?.role === 'guest' ? await requestById(visitor.request) : null;
    if (!req || req.code !== code) return json({ hotelRoom: stay.hotelRoom, status: 'none' });
    return json({ hotelRoom: stay.hotelRoom, status: req.status, video: req.video });
  });
}

// POST /api/guest/<code>/request { video }: ask for the concierge. The request
// id goes into a signed cookie, so only this browser can pick up the call.
export async function POST(request: Request, { params }: Params) {
  return handle(async () => {
    const { code } = await params;
    const stay = await stayOf(code);
    if (!stay) return json({ error: 'this code is not active: call the front desk from the room phone' }, 404);
    const visitor = visitorOf(request);
    if (visitor?.role === 'guest') {
      const open = await requestById(visitor.request);
      if (open && open.status !== 'done') return json({ error: 'you have already asked for the concierge' }, 409);
    }
    const video = (await body(request)).video === true;
    const req = await addRequest(stay, video);
    const guest: Visitor = { role: 'guest', request: req.id };
    return json({ status: req.status, video }, 201, { 'set-cookie': cookieHeader(guest) });
  });
}

// DELETE /api/guest/<code>/request: the guest stops waiting (or forgets a finished call).
export async function DELETE(request: Request) {
  return handle(async () => {
    const visitor = visitorOf(request);
    if (visitor?.role === 'guest') await finish((r) => r.id === visitor.request && r.status === 'waiting');
    return new Response(null, { status: 204, headers: { 'set-cookie': clearCookieHeader } });
  });
}
