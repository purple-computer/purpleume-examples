'use client';

import { useState } from 'react';
import { PurpleumeError } from '@purpleume/rtc';
import type { Room, RoomMessageEvent } from '@purpleume/rtc';

import { MAX_CHAT, type Announcement, type Booth as BoothInfo } from '@/lib/program';
import { Tile } from './tile';
import { message, parse, useRoom } from './use-room';

type Line = { id: number; who: string; text: string };
let lineId = 0;

/** A sponsor booth: everyone on camera and microphone, and the booth chat. */
export function Booth({ booth, onAnnouncement }: { booth: BoothInfo; onAnnouncement: (a: Announcement) => void }) {
  const [lines, setLines] = useState<Line[]>([]);
  const [note, setNote] = useState('');

  function onMessage({ topic, payload, from, participant }: RoomMessageEvent) {
    if (topic === 'chat' && from) {
      // Rendered as text: React escapes it.
      setLines((l) => [...l, { id: ++lineId, who: participant?.name ?? from.identity, text: payload.slice(0, MAX_CHAT) }]);
    }
    const a = topic === 'announce' && !from ? parse<Announcement>(payload) : null;
    if (a && typeof a.text === 'string') onAnnouncement(a);
  }
  async function publish(r: Room) {
    await r.localParticipant.publishCamera();
    await r.localParticipant.publishMicrophone();
  }
  const { room, status, refresh } = useRoom(`booth:${booth.id}`, onMessage, publish);

  async function send(text: string) {
    // Messages can still be connecting just after joining: try a few times.
    for (let attempt = 0; ; attempt++) {
      try {
        await room!.sendMessage(text, { topic: 'chat' });
        setLines((l) => [...l, { id: ++lineId, who: 'You', text }]);
        return;
      } catch (err) {
        if (err instanceof PurpleumeError && err.code === 'not_connected' && attempt < 5) {
          await new Promise((r) => setTimeout(r, 500));
          continue;
        }
        return setNote(`The message was not sent: ${message(err)}`);
      }
    }
  }

  const people = room ? [room.localParticipant, ...room.remoteParticipants.values()] : [];
  return (
    <section aria-label={`${booth.sponsor} booth`}>
      <h2>{booth.sponsor}</h2>
      <p className="note">{booth.pitch}</p>
      <p role="status" id="booth-status">
        {status || (room?.state === 'reconnecting' ? 'Reconnecting...' : `In the booth · ${people.length} here`)}
        {note && <span className="note"> {note}</span>}
      </p>
      {room && room.playbackBlockedElements.length > 0 && <button onClick={() => void room.resumePlayback().then(refresh)}>Play sound</button>}
      <div className="grid" id="booth-people">
        {people.map((p) => (
          <Tile key={p.identity} participant={p} />
        ))}
      </div>
      {room && <Chat lines={lines} onSend={send} />}
    </section>
  );
}

function Chat({ lines, onSend }: { lines: Line[]; onSend: (text: string) => Promise<void> }) {
  const [text, setText] = useState('');
  return (
    <div className="chat">
      <ol id="chat">
        {lines.map((l) => (
          <li key={l.id}>
            <b>{l.who}:</b> {l.text}
          </li>
        ))}
      </ol>
      <form
        id="chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim()) return;
          void onSend(text.trim());
          setText('');
        }}
      >
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={MAX_CHAT} placeholder="Say something to the booth" aria-label="Chat message" />{' '}
        <button disabled={!text.trim()}>Send</button>
      </form>
    </div>
  );
}
