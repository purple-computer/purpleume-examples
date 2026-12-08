'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ModerationIncident, Page } from '@purpleume/server';

import { ACTIONS, CATEGORIES, filterIncidents } from '@/lib/categories';
import type { FeedItem } from '@/lib/store';

import { api, time } from './api';
import { ParticipantActions } from './rooms';

/**
 * The incident list: GET /v1/moderation/incidents through this
 * application's server, newest first. The REST API filters by room and time;
 * category and action are filtered here, on the pages loaded so far.
 */
export function Incidents({ onOpenRoom }: { onOpenRoom: (room: string, region?: string) => void }) {
  const [room, setRoom] = useState('');
  const [since, setSince] = useState('');
  const [category, setCategory] = useState('');
  const [action, setAction] = useState('');
  const [incidents, setIncidents] = useState<ModerationIncident[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [selected, setSelected] = useState<ModerationIncident | null>(null);
  const [error, setError] = useState('');
  const [feed, setFeed] = useState<{ items: FeedItem[]; webhook: boolean } | null>(null);
  // The newest feed item when the list was loaded; anything newer is "new".
  const loadedAt = useRef(0);

  const load = useCallback(
    async (more: string | null) => {
      setError('');
      const q = new URLSearchParams();
      if (room.trim()) q.set('room', room.trim());
      // datetime-local is this computer's local time; the server gets UTC.
      if (since) q.set('since', new Date(since).toISOString());
      if (more) q.set('cursor', more);
      const a = await api<Page<ModerationIncident>>(`/api/incidents?${q}`);
      if (!a.ok) {
        setError(a.error);
        return;
      }
      setIncidents((old) => (more && old ? [...old, ...a.body.data] : a.body.data));
      setCursor(a.body.nextCursor);
      if (!more) loadedAt.current = Date.now();
    },
    [room, since],
  );

  useEffect(() => {
    void load(null);
    // Only on the first render: the filters apply when Search is pressed.
  }, []);

  // What the webhook received. Asked every 5 seconds.
  useEffect(() => {
    const ask = () => void api<{ items: FeedItem[]; webhook: boolean }>('/api/feed').then((a) => a.ok && setFeed(a.body));
    ask();
    const id = setInterval(ask, 5000);
    return () => clearInterval(id);
  }, []);

  const fresh = feed?.items.filter((i) => i.kind === 'flagged' && i.at > loadedAt.current - 60_000 && !incidents?.some((x) => x.id === i.incidentId)) ?? [];
  const pause = feed?.items.find((i) => i.kind === 'paused' || i.kind === 'resumed');
  const shown = incidents ? filterIncidents(incidents, { category, action }) : null;

  return (
    <section>
      {pause?.kind === 'paused' && (
        <p className="paused" role="status">
          Moderation is paused ({pause.reason}) since {time(pause.at)}
          {pause.resumesAt ? `, until ${time(pause.resumesAt)}` : ''}. No video is checked meanwhile.
        </p>
      )}
      {fresh.length > 0 && (
        <p className="new" role="status">
          {fresh.length} new {fresh.length === 1 ? 'flag' : 'flags'} from the webhook. <button onClick={() => void load(null)}>Show</button>
        </p>
      )}
      {feed && !feed.webhook && <p className="note">The webhook is not set up, so new flags appear when you press Search. See the README.</p>}

      <form
        className="filters"
        onSubmit={(e) => {
          e.preventDefault();
          setSelected(null);
          void load(null);
        }}
      >
        <label>
          Room <input value={room} onChange={(e) => setRoom(e.target.value)} placeholder="any" maxLength={128} />
        </label>
        <label>
          Since <input type="datetime-local" value={since} onChange={(e) => setSince(e.target.value)} />
        </label>
        <label>
          Category
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">any</option>
            {CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label>
          Action
          <select value={action} onChange={(e) => setAction(e.target.value)}>
            <option value="">any</option>
            {ACTIONS.map((a) => (
              <option key={a}>{a}</option>
            ))}
          </select>
        </label>
        <button>Search</button>
      </form>

      {error && <p role="alert">{error}</p>}
      {shown === null && !error && <p>Loading...</p>}
      {shown?.length === 0 && <p>No incidents.</p>}

      {selected && (
        <div className="detail" aria-label="Incident">
          <dl>
            <dt>Incident</dt>
            <dd>
              <code>{selected.id}</code>
            </dd>
            <dt>When</dt>
            <dd>{time(selected.createdAt)}</dd>
            <dt>Category</dt>
            <dd>
              {selected.category}, score {selected.score.toFixed(2)}
            </dd>
            <dt>Action taken</dt>
            <dd>{selected.action}</dd>
            <dt>Room</dt>
            <dd>
              <code>{selected.room.name ?? '-'}</code> (session <code>{selected.room.sid ?? '-'}</code>), region {selected.region}
            </dd>
            <dt>Participant</dt>
            <dd>
              <code>{selected.participant.identity ?? '-'}</code> (connection <code>{selected.participant.sid ?? '-'}</code>)
            </dd>
            <dt>Track</dt>
            <dd>
              {selected.track.source ?? '-'} <code>{selected.track.sid ?? ''}</code>
            </dd>
            <dt>Analysed in</dt>
            <dd>{selected.processedIn ?? '-'}</dd>
          </dl>
          {selected.room.name && selected.participant.identity && (
            <div className="actions">
              <ParticipantActions room={selected.room.name} region={selected.region} identity={selected.participant.identity} />
              <button onClick={() => onOpenRoom(selected.room.name!, selected.region)}>Open the room</button>
            </div>
          )}
        </div>
      )}

      {shown && shown.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>When</th>
              <th>Category</th>
              <th>Score</th>
              <th>Action</th>
              <th>Room</th>
              <th>Identity</th>
              <th>Source</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((i) => (
              <tr key={i.id} className="selectable" aria-selected={selected?.id === i.id} onClick={() => setSelected(i)}>
                <td>{time(i.createdAt)}</td>
                <td>{i.category}</td>
                <td>{i.score.toFixed(2)}</td>
                <td>{i.action}</td>
                <td>{i.room.name}</td>
                <td>{i.participant.identity}</td>
                <td>{i.track.source}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {cursor && (
        <p>
          <button onClick={() => void load(cursor)}>Load more</button>
        </p>
      )}
    </section>
  );
}
