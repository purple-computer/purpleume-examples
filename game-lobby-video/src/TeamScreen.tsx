import { useEffect, useRef } from 'react';
import { useMicrophone, useParticipants, usePlaybackBlocked, useRoom } from '@purpleume/react';

/** The match: voice only, with the player's team. */
export function TeamScreen({ team }: { team: 'a' | 'b' }) {
  const { state, room, disconnect } = useRoom();
  const participants = useParticipants();
  const microphone = useMicrophone();
  const playback = usePlaybackBlocked();

  const started = useRef(false);
  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    microphone.start().catch(() => {});
  }, [state, microphone]);

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Joining the team voice...</p>;
  return (
    <section>
      <h1>Match: team {team.toUpperCase()}</h1>
      <p role="status" id="status">
        Team voice ({room?.limits?.maxResolution === 'audio' ? 'audio only' : 'voice'}), {participants.length} on the team
      </p>
      <ul id="team">
        {participants.map((p) => (
          <li key={p.identity}>
            {p.name ?? p.identity} {p.isLocal ? '(you)' : ''} {p.microphone?.muted || !p.microphone ? '· muted' : '· talking allowed'}
          </li>
        ))}
      </ul>
      <p className="controls">
        <button onClick={() => void microphone.toggle()}>{microphone.enabled ? 'Mute' : 'Unmute'}</button>
        <button onClick={() => void disconnect()}>Leave the match</button>
        {playback.blocked && <button onClick={() => playback.resume()}>Play sound</button>}
      </p>
    </section>
  );
}
