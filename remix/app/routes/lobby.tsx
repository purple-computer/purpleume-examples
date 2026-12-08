// The lobby: a name and a room. The action signs in (a cookie) and redirects
// to the room page, whose loader decides whether to let the member in.
import { Form, data, redirect } from 'react-router';

import { ROOM_RE, cleanName } from '../rooms.server';
import { getUser, signIn } from '../session.server';
import type { Route } from './+types/lobby';

export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const user = await getUser(request);
  return { name: user?.name ?? '', room: url.searchParams.get('room') ?? 'lobby', left: url.searchParams.get('left') };
}

export async function action({ request }: Route.ActionArgs) {
  const form = await request.formData();
  const room = String(form.get('room') ?? '').trim().toLowerCase();
  const name = cleanName(form.get('name'));
  if (!ROOM_RE.test(room)) return data({ error: 'Room: 3 to 40 lowercase letters, digits or dashes', room }, { status: 400 });
  if (!name) return data({ error: 'Name: 1 to 40 characters', room }, { status: 400 });
  return redirect(`/rooms/${room}`, { headers: { 'set-cookie': await signIn(request, name) } });
}

export default function Lobby({ loaderData, actionData }: Route.ComponentProps) {
  return (
    <>
      <Form method="post">
        <label>
          Room <input id="room" name="room" required pattern="[a-z0-9][a-z0-9\-]{2,39}" defaultValue={actionData?.room ?? loaderData.room} autoComplete="off" />
        </label>
        <label>
          Your name <input id="name" name="name" required maxLength={40} defaultValue={loaderData.name} autoComplete="nickname" />
        </label>
        <button id="join">Join</button>
      </Form>
      {actionData?.error ? <p className="error">{actionData.error}</p> : loaderData.left && <p className="status">Left the room: {loaderData.left}</p>}
    </>
  );
}
