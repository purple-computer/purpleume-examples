'use client';

// Pieces shared by the teacher's and the students' pages.
import { useEffect, useRef, useState } from 'react';
import { PurpleumeError, Room } from '@purpleume/rtc';
import type { ConnectOptions, LocalParticipant, RemoteParticipant, RoomEventName, Track, TrackPublication } from '@purpleume/rtc';

/** The room object changes in place. These are the events after which the page has something new to show. */
export const REFRESH_ON: RoomEventName[] = [
  'participantJoined',
  'participantLeft',
  'trackPublished',
  'trackUnpublished',
  'trackSubscribed',
  'trackUnsubscribed',
  'trackMuted',
  'moderation',
  'trackModerationStatus',
  'reconnecting',
  'reconnected',
  'playbackBlocked',
  'messagesState',
];

export type Line = { who: string; text: string; mine: boolean };

export async function post(path: string, body?: unknown): Promise<Response> {
  return fetch(path, {
    method: 'POST',
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** With getToken, the SDK can fetch a new token when it has to reconnect. */
export async function getToken(): Promise<string> {
  const res = await post('/api/token');
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `The server answered ${res.status}.`);
  return body.token;
}

/**
 * Connects to one room at a time. Two connections with the same identity
 * replace each other, so a join waits until the one before it has connected
 * (or failed), and a room that is no longer wanted by then is left before the
 * next join starts. React runs effects twice in development, which starts two
 * joins at once.
 */
export class ConnectQueue {
  private last: Promise<unknown> = Promise.resolve();

  /** The room, or null when `wanted()` turned false meanwhile. */
  connect(options: ConnectOptions, wanted: () => boolean): Promise<Room | null> {
    const run = this.last.then(async () => {
      if (!wanted()) return null;
      const room = await Room.connect(await getToken(), { ...options, getToken });
      if (wanted()) return room;
      await room.disconnect();
      return null;
    });
    this.last = run.catch(() => null);
    return run;
  }
}

export function message(err: unknown): string {
  if (err instanceof PurpleumeError) return `${err.code}: ${err.message}`;
  return err instanceof Error ? err.message : String(err);
}

/** The words next to a video that purpleUMe blurred or blacked out by itself. */
function concealed(publication: TrackPublication | undefined, isLocal: boolean): string {
  if (publication?.moderation !== 'flagged') return '';
  return isLocal ? ' - your video is hidden by moderation' : ' - hidden by moderation';
}

/** One participant's camera (or screen share), with their microphone when they are not you. */
export function Tile({
  participant,
  label,
  source = 'camera',
  withAudio = true,
}: {
  participant: LocalParticipant | RemoteParticipant | undefined;
  label: string;
  source?: 'camera' | 'screen';
  withAudio?: boolean;
}) {
  const video = participant?.getPublication(source);
  const microphone = participant?.getPublication('microphone');
  return (
    <figure data-source={source} data-identity={participant?.identity}>
      {video?.track && !video.muted ? <Media track={video.track} /> : <div className="no-video" />}
      {/* You do not hear yourself. */}
      {withAudio && participant && !participant.isLocal && microphone?.track && <Media track={microphone.track} />}
      <figcaption>
        {label}
        {microphone?.muted && ' (muted)'}
        {concealed(video, participant?.isLocal ?? false)}
      </figcaption>
    </figure>
  );
}

export function Media({ track }: { track: Track }) {
  const ref = useRef<HTMLVideoElement & HTMLAudioElement>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    track.attach(element);
    return () => {
      track.detach(element);
    };
  }, [track]);

  return track.kind === 'video' ? <video ref={ref} playsInline muted /> : <audio ref={ref} />;
}

export function ChatBox({ lines, canSend, onSend }: { lines: Line[]; canSend: boolean; onSend: (text: string) => Promise<void> }) {
  const [text, setText] = useState('');
  return (
    <section className="chat" aria-label="Chat">
      <ol>
        {lines.map((line, i) => (
          // Text is rendered as text: React escapes it.
          <li key={i} className={line.mine ? 'mine' : undefined}>
            <b>{line.who}:</b> {line.text}
          </li>
        ))}
      </ol>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void onSend(text.slice(0, 500));
          setText('');
        }}
      >
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={500} placeholder="Type a message" disabled={!canSend} aria-label="Message" />{' '}
        <button disabled={!canSend || !text.trim()}>Send</button>
      </form>
    </section>
  );
}
