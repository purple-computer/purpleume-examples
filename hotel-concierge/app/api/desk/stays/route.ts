import { checkIn, checkOut, HOTEL_ROOMS, visitorOf } from '@/lib/desk';
import { body, handle, json } from '@/lib/http';
import { notFound, rest } from '@/lib/purpleume';

// POST /api/desk/stays { hotelRoom, action: "check-in" | "check-out" }.
// Your property system would call this. Check-in makes a new code for the
// room's card; checkout makes it stop working and ends the room's calls.
export async function POST(request: Request) {
  return handle(async () => {
    if (visitorOf(request)?.role !== 'concierge') return json({ error: 'concierge only' }, 403);
    const input = await body(request);
    const hotelRoom = String(input.hotelRoom ?? '');
    if (!HOTEL_ROOMS.includes(hotelRoom)) return json({ error: 'no such hotel room' }, 400);
    if (input.action === 'check-in') {
      await checkIn(hotelRoom);
      return json({ hotelRoom, occupied: true });
    }
    if (input.action === 'check-out') {
      for (const room of await checkOut(hotelRoom)) {
        await rest().rooms.close(room).catch((err) => {
          if (!notFound(err)) throw err;
        });
      }
      return json({ hotelRoom, occupied: false });
    }
    return json({ error: 'action is check-in or check-out' }, 400);
  });
}
