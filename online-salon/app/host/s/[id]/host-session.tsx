'use client';

// The host in a session: camera, microphone and screen; the members with their
// raised hands; Bring on, Take off, and Remove with a ban.
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { RoomAudio, RoomProvider, useCamera, useMessages, useMicrophone, useRemoteParticipants, useRoom, useScreenShare } from '@purpleume/react';

import { fetchJson } from '../../../fetch-json';
import { Chat, describe, Stage } from '../../../room-parts';

export function HostSession({ id }: { id: string }) {
  const [ended, setEnded] = useState('');
  if (ended)
    return (
      <main>
        <p role="status">{ended}</p>
        <Link href="/host">Back</Link>
      </main>
    );
  return (
    <main className="wide">
      <RoomProvider
        getToken={async () => (await fetchJson<{ token: string }>(`/api/host/sessions/${id}/token`, { method: 'POST' })).token}
        options={{ messages: true }}
        onError={(err) => setEnded(describe(err))}
        onDisconnected={(reason) => setEnded(`You left the session (${reason}).`)}
      >
        <Console id={id} />
        <RoomAudio />
      </RoomProvider>
    </main>
  );
}

function Console({ id }: { id: string }) {
  const { state, disconnect } = useRoom();
  const camera = useCamera();
  const microphone = useMicrophone();
  const screen = useScreenShare();
  const members = useRemoteParticipants();
  const hands = useMessages('hand').messages.filter((m) => !m.isLocal);
  const [speakers, setSpeakers] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const started = useRef(false);

  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch((err: Error) => setNote(`Camera: ${describe(err)}`));
    microphone.start().catch((err: Error) => setNote(`Microphone: ${describe(err)}`));
  }, [state, camera, microphone]);

  // Who is on camera, as the server keeps it (also after a reload).
  useEffect(() => {
    fetchJson<{ sessions: { id: string; speakers: string[] }[] }>('/api/host/sessions')
      .then((a) => setSpeakers(a.sessions.find((s) => s.id === id)?.speakers ?? []))
      .catch(() => {});
  }, [id]);

  const act = useCallback(
    async (path: string, body: unknown) => {
      try {
        const answer = await fetchJson<{ speakers?: string[] }>(path, { body });
        if (answer.speakers) setSpeakers(answer.speakers);
        setNote('');
      } catch (err) {
        setNote((err as Error).message);
      }
    },
    [],
  );

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Joining...</p>;
  return (
    <div className="call">
      <div>
        <p className="controls">
          <button onClick={() => void microphone.setMuted(!microphone.muted)}>{microphone.muted ? 'Unmute' : 'Mute'}</button>
          <button onClick={() => void camera.toggle()}>{camera.enabled ? 'Camera off' : 'Camera on'}</button>
          <button onClick={() => void screen.toggle().catch((err: Error) => setNote(describe(err)))}>{screen.enabled ? 'Stop sharing' : 'Share notes'}</button>
          <button onClick={() => void disconnect()}>Leave</button>
          {note && <span role="status">{note}</span>}
        </p>
        <Stage />
        <h2>Members here</h2>
        <table>
          <tbody>
            {members.map((p) => {
              const raised = hands.some((h) => h.from?.identity === p.identity);
              const on = speakers.includes(p.identity);
              return (
                <tr key={p.identity} data-identity={p.identity} data-raised={raised}>
                  <td>
                    {p.name} {raised && <strong>(hand raised)</strong>}
                  </td>
                  <td className="controls">
                    <button className="stage" onClick={() => act(`/api/host/sessions/${id}/stage`, { member: p.identity, on: !on })}>
                      {on ? 'Take off' : 'Bring on'}
                    </button>
                    <button className="remove" onClick={() => act(`/api/host/sessions/${id}/remove`, { member: p.identity })}>
                      Remove and ban
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Chat />
    </div>
  );
}
