'use client';

import { useCallback, useEffect, useState } from 'react';
import type { Page, Participant, Room } from '@purpleume/server';

import { api, time } from './api';

type Selected = { name: string; region?: string } | null;

/** The rooms that are open now, and the participants of the one selected. Both refresh every 5 seconds. */
export function Rooms({ selected, onSelect }: { selected: Selected; onSelect: (room: Selected) => void }) {
  const [rooms, setRooms] = useState<Room[] | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const a = await api<Page<Room>>('/api/rooms');
    if (a.ok) {
      setRooms(a.body.data);
      setError('');
    } else {
      setError(a.error);
    }
  }, []);

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 5000);
    return () => clearInterval(id);
  }, [load]);

  return (
    <section>
      {error && <p role="alert">{error}</p>}
      {rooms === null && !error && <p>Loading...</p>}
      {rooms?.length === 0 && <p>No room is open right now.</p>}
      {rooms && rooms.length > 0 && (
        <table aria-label="Rooms">
          <thead>
            <tr>
              <th>Room</th>
              <th>Region</th>
              <th>People</th>
              <th>Open since</th>
              <th>Moderated</th>
            </tr>
          </thead>
          <tbody>
            {rooms.map((r) => (
              <tr key={r.sid} className="selectable" aria-selected={selected?.name === r.name} onClick={() => onSelect({ name: r.name, region: r.region })}>
                <td>{r.name}</td>
                <td>{r.region}</td>
                <td>{r.participantCount}</td>
                <td>{time(r.createdAt)}</td>
                <td>{r.moderated ? 'yes' : 'no'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {selected && <Participants key={selected.name} room={selected.name} region={selected.region} onClosed={() => onSelect(null)} />}
    </section>
  );
}

function Participants({ room, region, onClosed }: { room: string; region?: string; onClosed: () => void }) {
  const [people, setPeople] = useState<Participant[] | null>(null);
  const [error, setError] = useState('');
  const base = `/api/rooms/${encodeURIComponent(room)}`;
  const query = region ? `?region=${encodeURIComponent(region)}` : '';

  const load = useCallback(async () => {
    const a = await api<{ data: Participant[] }>(`${base}/participants${query}`);
    if (a.ok) {
      setPeople(a.body.data);
      setError('');
    } else {
      setPeople([]);
      setError(a.error.startsWith('not_found') ? 'This room is not open any more.' : a.error);
    }
  }, [base, query]);

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 5000);
    return () => clearInterval(id);
  }, [load]);

  async function close(): Promise<void> {
    if (!confirm(`Close ${room}? Everyone in it is disconnected.`)) return;
    const a = await api(`${base}${query}`, { method: 'DELETE' });
    if (a.ok || a.status === 404) onClosed();
    else setError(a.error);
  }

  return (
    <div className="detail" aria-label="Participants">
      <h2>
        {room} <button onClick={() => void close()}>Close the room</button>
      </h2>
      {error && <p role="alert">{error}</p>}
      {people?.length === 0 && !error && <p>Nobody is in the room.</p>}
      {people && people.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Identity</th>
              <th>Name</th>
              <th>Joined</th>
              <th>Connection</th>
              <th>Video moderation</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {people.map((p) => (
              <tr key={p.sid} data-identity={p.identity}>
                <td>
                  <code>{p.identity}</code>
                </td>
                <td>{p.name}</td>
                <td>{time(p.joinedAt)}</td>
                <td>{p.connection ?? '-'}</td>
                <td>
                  {p.tracks
                    .filter((t) => t.kind === 'video')
                    .map((t) => `${t.source}: ${t.moderation ?? '-'}`)
                    .join(', ') || '-'}
                </td>
                <td>
                  <ParticipantActions room={room} region={region} identity={p.identity} onDone={() => void load()} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/**
 * Remove: disconnects the participant; with a token they still hold, they
 * can join again at once. Ban: also keeps the identity out of this room
 * until those tokens expire.
 */
export function ParticipantActions({ room, region, identity, onDone }: { room: string; region?: string; identity: string; onDone?: () => void }) {
  const [note, setNote] = useState('');

  async function remove(ban: boolean): Promise<void> {
    if (ban && !confirm(`Ban ${identity} from ${room}? They cannot join this room again until their tokens expire.`)) return;
    const q = new URLSearchParams();
    if (ban) q.set('ban', '1');
    if (region) q.set('region', region);
    const a = await api(`/api/rooms/${encodeURIComponent(room)}/participants/${encodeURIComponent(identity)}?${q}`, { method: 'DELETE' });
    if (a.ok) setNote(ban ? 'Removed and banned.' : 'Removed.');
    else setNote(a.status === 404 ? 'Not in the room any more.' : a.error);
    onDone?.();
  }

  return (
    <span className="actions">
      <button onClick={() => void remove(false)}>Remove</button>
      <button onClick={() => void remove(true)}>Remove and ban</button>
      {note && <span role="status">{note}</span>}
    </span>
  );
}
