'use client';

import { useState } from 'react';
import type { Room, RoomMessageEvent } from '@purpleume/rtc';

import { AGENDA, MAX_ANNOUNCEMENT, roleOf, type Announcement, type Role } from '@/lib/program';
import { Media } from './media';
import { Tile } from './tile';
import { message, parse, useRoom } from './use-room';

/** The main stage: the speakers' cameras and slides, and the agenda. */
export function Stage({ role, onAnnouncement }: { role: Role; onAnnouncement: (a: Announcement) => void }) {
  const [note, setNote] = useState('');
  const speaker = role === 'speaker';

  function onMessage({ topic, payload, from }: RoomMessageEvent) {
    // Announcements come from the server only: no `from`.
    const a = topic === 'announce' && !from ? parse<Announcement>(payload) : null;
    if (a && typeof a.text === 'string') onAnnouncement(a);
  }
  async function publish(r: Room) {
    if (!speaker) return;
    await r.localParticipant.publishCamera();
    await r.localParticipant.publishMicrophone();
  }
  const { room, status, refresh } = useRoom('stage', onMessage, publish);

  const speakers = room ? [room.localParticipant, ...room.remoteParticipants.values()].filter((p) => roleOf(p.identity) === 'speaker') : [];
  const screen = speakers.map((p) => p.getPublication('screen')).find((pub) => pub?.track);
  const sharing = !!room?.localParticipant.getPublication('screen');

  async function toggleSlides() {
    try {
      if (sharing) await room!.localParticipant.unpublish('screen');
      // From a click: browsers ask which tab or window to share.
      else await room!.localParticipant.publishScreen();
    } catch (err) {
      setNote(`Share slides: ${message(err)}`);
    }
    refresh();
  }

  async function announce(text: string) {
    const res = await fetch('/api/announce', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) });
    const body = await res.json().catch(() => ({}));
    setNote(res.ok ? `Announced in ${body.sent.length} room(s).` : (body.error ?? 'Not announced.'));
  }

  return (
    <section aria-label="Main stage">
      <h2>Main stage</h2>
      <p role="status" id="stage-status">
        {status || (room?.state === 'reconnecting' ? 'Reconnecting...' : speaker ? 'Live: you are on stage.' : 'Watching the stage.')}
        {room && ` · ${room.remoteParticipants.size + 1} here`}
        {note && <span className="note"> {note}</span>}
      </p>
      {room && (
        <div className="controls">
          {speaker && (
            <button id="slides" onClick={() => void toggleSlides()}>
              {sharing ? 'Stop sharing' : 'Share slides'}
            </button>
          )}
          {room.playbackBlockedElements.length > 0 && <button onClick={() => void room.resumePlayback().then(refresh)}>Play sound</button>}
        </div>
      )}
      {screen?.track && (
        <figure className="slides">
          <Media track={screen.track} />
        </figure>
      )}
      <div className="grid" id="speakers">
        {speakers.map((p) => (
          <Tile key={p.identity} participant={p} />
        ))}
        {room && speakers.length === 0 && <p className="wait">No speaker is on stage right now. Visit the expo hall.</p>}
      </div>
      {speaker && <Announce onAnnounce={announce} />}
      <h3>Agenda</h3>
      <ol className="agenda">
        {AGENDA.map((t) => (
          <li key={t.time}>
            <time>{t.time}</time> {t.title}
            {t.speaker && <span className="note"> · {t.speaker}</span>}
          </li>
        ))}
      </ol>
    </section>
  );
}

function Announce({ onAnnounce }: { onAnnounce: (text: string) => Promise<void> }) {
  const [text, setText] = useState('');
  return (
    <form
      id="announce"
      onSubmit={(e) => {
        e.preventDefault();
        if (!text.trim()) return;
        void onAnnounce(text.trim());
        setText('');
      }}
    >
      <input value={text} onChange={(e) => setText(e.target.value)} maxLength={MAX_ANNOUNCEMENT} placeholder="Announce to the stage and every booth" aria-label="Announcement" />{' '}
      <button disabled={!text.trim()}>Announce</button>
    </form>
  );
}
