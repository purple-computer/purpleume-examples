'use client';

// Shared by the viewer's, the casters' and the producer's pages: the match on
// air and the program layout, which every browser composes itself.
import { useEffect, useState } from 'react';
import { PurpleumeError } from '@purpleume/rtc';
import { RoomAudio, usePlaybackBlocked, useRoom, useTracks, VideoTrack, type TrackReference } from '@purpleume/react';

export type Match = { name: string; room: string };

export function describe(err: Error): string {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err.message;
}

/** The match on air, asked every few seconds: a switch moves every page to the new room. */
export function useMatch(): Match | null | undefined {
  const [match, setMatch] = useState<Match | null | undefined>(undefined);
  useEffect(() => {
    let stop = false;
    const ask = async () => {
      const res = await fetch('/api/match').catch(() => null);
      if (!stop && res?.ok) setMatch((await res.json()).match);
    };
    void ask();
    const t = setInterval(() => void ask(), 4000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, []);
  return match;
}

/** Fetches a token for the match on air; the SDK calls it again when it reconnects. */
export async function getToken(): Promise<string> {
  const res = await fetch('/api/token', { method: 'POST' });
  const answer = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(answer.error ?? `The server answered ${res.status}.`);
  return answer.token as string;
}

/**
 * The program: the game feed large, the two casters in the corners. The
 * tracks are told apart by the identity of who publishes them. All audio
 * (the game and both casters) is played by RoomAudio and mixed by the browser.
 */
export function Program() {
  const { state } = useRoom();
  const cameras = useTracks({ sources: ['camera'] });
  const playback = usePlaybackBlocked();
  const of = (identity: string) => cameras.find((t) => t.participant.identity === identity);
  return (
    <>
      {state === 'reconnecting' && <p role="status">Reconnecting...</p>}
      {playback.blocked && (
        <button id="play" onClick={() => void playback.resume()}>
          Play sound
        </button>
      )}
      <div className="program">
        <Slot className="feed" item={of('feed')} empty="Waiting for the game feed..." />
        <Slot className="caster caster-1" item={of('caster-1')} empty="Caster 1" />
        <Slot className="caster caster-2" item={of('caster-2')} empty="Caster 2" />
      </div>
      <RoomAudio />
    </>
  );
}

function Slot({ className, item, empty }: { className: string; item: TrackReference | undefined; empty: string }) {
  const showing = item?.track && !item.track.muted;
  return (
    <figure className={className} data-identity={item?.participant.identity}>
      {showing ? <VideoTrack track={item.track} mirror={false} /> : <div className="off">{empty}</div>}
      {item && <figcaption>{item.participant.isLocal ? 'You' : item.participant.name}</figcaption>}
    </figure>
  );
}

/** The crew's sign-in, a stand-in for your staff accounts. */
export function CrewSignIn({ roles, onDone }: { roles: string[]; onDone: () => void }) {
  const [passcode, setPasscode] = useState('');
  const [as, setAs] = useState(roles[0]);
  const [note, setNote] = useState('');
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const res = await fetch('/api/crew/sign-in', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ passcode, as }) });
        if (!res.ok) return setNote((await res.json().catch(() => ({}))).error ?? `The server answered ${res.status}.`);
        onDone();
      }}
    >
      {roles.length > 1 && (
        <label>
          You are{' '}
          <select id="as" value={as} onChange={(e) => setAs(e.target.value)}>
            {roles.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </label>
      )}
      <label>
        Crew passcode <input id="passcode" type="password" value={passcode} onChange={(e) => setPasscode(e.target.value)} required />
      </label>
      <button id="sign-in">Sign in</button>
      {note && <p role="alert">{note}</p>}
    </form>
  );
}

/** Who this browser is signed in as on the crew: undefined while loading, null when not. */
export function useCrew(): [string | null | undefined, () => void] {
  const [as, setAs] = useState<string | null | undefined>(undefined);
  const [n, setN] = useState(0);
  useEffect(() => {
    void fetch('/api/crew/sign-in').then(async (res) => setAs(res.ok ? (await res.json()).as : null));
  }, [n]);
  return [as, () => setN((x) => x + 1)];
}
