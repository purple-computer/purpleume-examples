// The office: one standing room per team. Rooms are not created anywhere:
// a team room starts when the first person drops in and ends when the last
// one leaves. Who is in each room comes from purpleUMe's REST API.
import { accessToken, notFound, rest } from './purpleume';
import type { Person } from './session';

/** Teams from TEAMS (comma-separated), each with a stable room name. */
export function teams(): { name: string; room: string }[] {
  const names = (process.env.TEAMS || 'Design,Engineering,Sales')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
  const prefix = process.env.ROOM_PREFIX || 'office-';
  return names.map((name) => ({ name, room: prefix + name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') }));
}

export const teamByName = (name: unknown) => teams().find((t) => t.name === name) ?? null;

export const KNOCK_TOPIC = 'knock';

export type Present = { identity: string; name: string; microphone: boolean; camera: boolean };
export type Floor = { team: string; room: string; people: Present[] }[];

/** The token for the team room the person picked. */
export function teamToken(team: { room: string }, who: Person): string {
  return accessToken().mint({
    room: team.room,
    identity: who.id,
    name: who.name,
    ttl: 300, // seconds to join; reconnects ask again
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: false },
  });
}

// purpleume:excerpt start
/**
 * Who is in each team room right now. One call lists the open rooms; only the
 * rooms of the office with someone in them are asked for their participants.
 */
export async function floor(): Promise<Floor> {
  const open = new Set<string>();
  for await (const room of rest().rooms.listAll()) if (room.participantCount > 0) open.add(room.name);

  return Promise.all(
    teams().map(async (team) => {
      if (!open.has(team.room)) return { team: team.name, room: team.room, people: [] };
      try {
        const page = await rest().participants.list(team.room);
        const people = page.data.map((p) => ({
          identity: p.identity,
          name: p.name ?? p.identity,
          microphone: p.tracks.some((t) => t.source === 'microphone' && !t.muted),
          camera: p.tracks.some((t) => t.source === 'camera' && !t.muted),
        }));
        return { team: team.name, room: team.room, people };
      } catch (err) {
        if (!notFound(err)) throw err; // the last person left in between
        return { team: team.name, room: team.room, people: [] };
      }
    }),
  );
}
// purpleume:excerpt end

/**
 * A knock from someone on the floor plan to one person inside a team room.
 * The sender is not in the room, so the server sends it, to that identity only.
 */
export async function knock(team: { room: string }, to: string, from: Person, text: string): Promise<boolean> {
  try {
    await rest().rooms.sendMessage(team.room, { topic: KNOCK_TOPIC, payload: JSON.stringify({ from: from.name, text }), to: [to] });
    return true;
  } catch (err) {
    if (notFound(err)) return false; // they are not in that room any more
    throw err;
  }
}

