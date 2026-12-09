// /m/:id: the meeting link. The loader turns away an id this server did not
// make; the action is the lobby's Join, which sets the attendee's cookie. The
// call itself runs in the browser (meeting.tsx in app/).
import { data, type ShouldRevalidateFunction } from 'react-router';

import { Meeting } from '../meeting';
import { cleanName } from '../lib/config.server';
import { roomOf } from '../lib/meetings.server';
import { join } from '../lib/session.server';
import type { Route } from './+types/meeting';

export function loader({ params }: Route.LoaderArgs) {
  // The token route checks the id again, since that check is the one that matters.
  if (!roomOf(params.id)) throw data('No such meeting', { status: 404 });
  return { id: params.id };
}

// POST /m/:id { name }: anyone with the link enters a name. The server makes
// the identity and keeps it, with the meeting, in a signed cookie: the same
// person after a reload, and nobody can pick someone else's.
export async function action({ request, params }: Route.ActionArgs) {
  if (!roomOf(params.id)) throw data('No such meeting', { status: 404 });
  const name = cleanName((await request.formData()).get('name'));
  if (!name) return data({ joined: false as const, error: 'Enter your name.' }, { status: 400 });
  return data({ joined: true as const }, { headers: { 'set-cookie': await join(request, params.id, name) } });
}

// Loaders run again after any action on the page. Nothing in this loader
// changes with the cookie, so only a new meeting id reloads it.
export const shouldRevalidate: ShouldRevalidateFunction = ({ currentParams, nextParams }) => currentParams.id !== nextParams.id;

export function meta() {
  return [{ title: 'Meeting' }];
}

export default function MeetingPage({ loaderData }: Route.ComponentProps) {
  return (
    <main className="wide">
      <Meeting key={loaderData.id} id={loaderData.id} />
    </main>
  );
}
