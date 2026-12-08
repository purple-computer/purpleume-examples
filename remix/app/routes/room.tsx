// /rooms/:roomId: the loader lets a signed-in member in and hands the page a
// token for this room only. The call itself runs in the browser (call.tsx).
import { data, type ShouldRevalidateFunction } from 'react-router';

import { Call } from '../call';
import { mayEnter, mintToken } from '../rooms.server';
import { requireUser } from '../session.server';
import type { Route } from './+types/room';

export async function loader({ request, params }: Route.LoaderArgs) {
  const user = await requireUser(request, params.roomId);
  if (!mayEnter(user, params.roomId)) throw data('You may not enter this room', { status: 403 });
  return { roomId: params.roomId, name: user.name, token: mintToken(user, params.roomId) };
}

// Loaders run again after any action on the page. A new token in the loader
// data must not restart the call: keep the first one and let getToken fetch
// the next ones. Revalidate only when the room changes.
export const shouldRevalidate: ShouldRevalidateFunction = ({ currentParams, nextParams }) => currentParams.roomId !== nextParams.roomId;

export function meta({ params }: Route.MetaArgs) {
  return [{ title: `${params.roomId} - purpleUMe video call` }];
}

export default function RoomPage({ loaderData }: Route.ComponentProps) {
  // key: moving to another room mounts a new Call, which joins that room.
  return <Call key={loaderData.roomId} roomId={loaderData.roomId} name={loaderData.name} token={loaderData.token} />;
}
