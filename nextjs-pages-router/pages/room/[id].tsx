import type { GetServerSideProps } from 'next';
import dynamic from 'next/dynamic';

import { ROOM_RE } from '@/lib/config';
import { getUser } from '@/lib/session';

// The SDK needs the browser (WebRTC, the camera), and the Pages Router renders
// every page on the server for the first request. ssr: false keeps the call
// component, and @purpleume/rtc with it, out of that render.
const Call = dynamic(() => import('@/components/Call').then((m) => m.Call), {
  ssr: false,
  loading: () => <p role="status">Loading...</p>,
});

type Props = { room: string; name: string };

export const getServerSideProps: GetServerSideProps<Props> = async ({ req, params }) => {
  const room = String(params?.id ?? '');
  if (!ROOM_RE.test(room)) return { notFound: true };
  const user = getUser(req);
  if (!user) return { redirect: { destination: `/?next=${encodeURIComponent(`/room/${room}`)}`, permanent: false } };
  return { props: { room, name: user.name } };
};

export default function RoomPage({ room, name }: Props) {
  return (
    <>
      <h1>
        Room {room} <small>as {name}</small>
      </h1>
      {/* A new key for a new room: client-side navigation reuses the page. */}
      <Call key={room} room={room} />
    </>
  );
}
