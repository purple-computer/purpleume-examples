import QRCode from 'qrcode';

import { stays, visitorOf } from '@/lib/desk';
import { handle, json } from '@/lib/http';

// GET /api/desk/qr?room=101: the QR code for the card in that hotel room, as
// SVG. It holds the address of the guest page with the stay's code in it. The
// code is not a purpleUMe token: it only lets a guest ask for the concierge.
export async function GET(request: Request) {
  return handle(async () => {
    if (visitorOf(request)?.role !== 'concierge') return json({ error: 'concierge only' }, 403);
    const url = new URL(request.url);
    const stay = (await stays())[url.searchParams.get('room') ?? ''];
    if (!stay) return json({ error: 'no guest in this room' }, 404);
    const svg = await QRCode.toString(`${url.origin}/g/${stay.code}`, { type: 'svg', margin: 2, width: 320 });
    return new Response(svg, { headers: { 'content-type': 'image/svg+xml', 'cache-control': 'no-store' } });
  });
}
