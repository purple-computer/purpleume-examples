// GET /api/rooms: the rooms of the page's list, with their type and the
// resolution their tokens carry.
import { ConfigError, json } from '../lib/http.js';
import { resolutionFor, ROOMS } from '../lib/rooms.js';

export async function GET() {
  try {
    const rooms = Object.entries(ROOMS).map(([name, room]) => ({ name, title: room.title, type: room.type, maxResolution: resolutionFor(name) }));
    return json({ rooms });
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      return json({ error: err.message }, 500);
    }
    throw err;
  }
}
