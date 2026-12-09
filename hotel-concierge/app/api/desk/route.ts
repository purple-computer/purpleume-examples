import { HOTEL_ROOMS, requests, stays, visitorOf } from '@/lib/desk';
import { handle, json } from '@/lib/http';

// GET /api/desk: the hotel rooms with a guest, the waiting requests, the
// current call and the latest finished ones. The desk page asks every few seconds.
export async function GET(request: Request) {
  return handle(async () => {
    if (visitorOf(request)?.role !== 'concierge') return json({ error: 'concierge only' }, 403);
    const [all, list] = await Promise.all([stays(), requests()]);
    const view = ({ id, hotelRoom, video, createdAt, status, answeredAt, endedAt }: (typeof list)[number]) => ({ id, hotelRoom, video, createdAt, status, answeredAt, endedAt });
    return json({
      // The guest page of each card, for printing (and for trying it on your computer).
      rooms: HOTEL_ROOMS.map((hotelRoom) => ({ hotelRoom, occupied: Boolean(all[hotelRoom]), link: all[hotelRoom] ? `/g/${all[hotelRoom].code}` : null })),
      waiting: list.filter((r) => r.status === 'waiting').map(view),
      current: list.filter((r) => r.status === 'answered').map(view)[0] ?? null,
      finished: list.filter((r) => r.status === 'done').slice(-10).reverse().map(view),
      now: Date.now(),
    });
  });
}
