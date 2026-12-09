'use client';

import { useCallback, useState } from 'react';

import { Call } from '../../call';

export function HostCall({ id }: { id: string }) {
  const [joined, setJoined] = useState(false);
  const [note, setNote] = useState('');
  const getToken = useCallback(async () => {
    const res = await fetch(`/api/invites/${id}/host-token`, { method: 'POST' });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error ?? `The server answered ${res.status}.`);
    return body.token as string;
  }, [id]);

  if (joined) {
    return (
      <Call
        getToken={getToken}
        publish
        onEnded={(text) => {
          setJoined(false);
          setNote(text);
        }}
      />
    );
  }
  return (
    <>
      <button onClick={() => setJoined(true)}>Join the call</button>
      {note && <p role="status">{note}</p>}
    </>
  );
}
