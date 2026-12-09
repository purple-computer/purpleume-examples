import { cleanName } from '../lib/identity';

// POST /api/session { name }: the name people see in the rooms. A stand-in for
// your sign-in: it keeps a random id and the name in cookies.
export default defineAudioRoomsHandler(async (event) => {
  const body = await readBody<{ name?: unknown }>(event).catch(() => null);
  const name = cleanName(body?.name);
  if (!name) throw new HttpAnswer(400, 'enter a name');
  const me = startSession(event, name);
  return { name: me.name };
});
