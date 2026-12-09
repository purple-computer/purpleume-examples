// The rooms of this example and their type. In your app this is a column of
// your rooms table, set when the room is booked; it stands here as a list.
//
// The resolution is a property of the room, not of a person: every token for
// one room must carry the same maxResolution, so it is always read from here
// and never taken from the request.
import { ConfigError } from './http.js';

export const ROOMS = {
  'support-line': { title: 'Support line', type: 'voice' },
  standup: { title: 'Team stand-up', type: 'standard' },
  'design-review': { title: 'Design review', type: 'high' },
};

/** The room type and the token's maxResolution for it. */
export const RESOLUTION_OF_TYPE = { voice: 'audio', standard: '720p', high: '1080p' };

// From lowest to highest. 1080p needs the Business plan and 2160p Enterprise;
// a token above the project's plan is refused when someone joins.
const ORDER = ['audio', '720p', '1080p', '2160p'];

/** The highest maxResolution your plan allows (PLAN_MAX_RESOLUTION, default 720p). */
export function planMax() {
  const value = process.env.PLAN_MAX_RESOLUTION || '720p';
  if (!ORDER.includes(value) || value === 'audio') {
    throw new ConfigError('Set PLAN_MAX_RESOLUTION to 720p, 1080p or 2160p (see .env.example)');
  }
  return value;
}

/** The maxResolution of a room: its type's, lowered to what the plan allows. */
export function resolutionFor(name) {
  const room = ROOMS[name];
  if (!room) return null;
  const want = RESOLUTION_OF_TYPE[room.type];
  const max = planMax();
  return ORDER.indexOf(want) > ORDER.indexOf(max) ? max : want;
}
