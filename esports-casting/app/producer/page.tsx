'use client';

import { useState } from 'react';
import { RoomProvider } from '@purpleume/react';

import { CrewSignIn, describe, getToken, Program, useCrew, useMatch } from '../stage';

type Whip = { server: string; token: string; hours: number };

// The producer's panel: the match on air, the settings for OBS, cue lines,
// the casters' microphones, and a preview of the program.
export default function Producer() {
  const [as, refresh] = useCrew();
  const match = useMatch();
  const [name, setName] = useState('');
  const [cue, setCue] = useState('');
  const [whip, setWhip] = useState<Whip | null>(null);
  const [muted, setMuted] = useState<Record<string, boolean>>({});
  const [note, setNote] = useState('');

  async function post(path: string, body?: unknown): Promise<Record<string, unknown> | null> {
    setNote('');
    const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setNote(data.error ?? `The server answered ${res.status}.`);
      return null;
    }
    return data;
  }

  if (as === undefined || match === undefined) return <main>Loading...</main>;
  if (as !== 'producer')
    return (
      <main>
        <h1>Producer sign-in</h1>
        <CrewSignIn roles={['producer']} onDone={refresh} />
      </main>
    );
  return (
    <main className="wide">
      <h1>Producer {match && <span className="muted">- on air: {match.name}</span>}</h1>
      {note && <p role="alert">{note}</p>}
      <div className="columns">
        <section aria-label="Preview">
          {match ? (
            <RoomProvider key={match.room} getToken={getToken} onError={(err) => setNote(describe(err))}>
              <Program />
            </RoomProvider>
          ) : (
            <p>Put a match on air.</p>
          )}
        </section>
        <aside>
          <form
            aria-label="Match"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await post('/api/producer/match', { name })) {
                setWhip(null);
                setMuted({});
              }
            }}
          >
            <label>
              Next match <input id="match" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Semifinal 1: Aurora vs Basalt" required />
            </label>
            <button id="on-air">Put on air</button>
          </form>
          {match && (
            <>
              <h2>OBS</h2>
              {!whip ? (
                <button id="show-whip" onClick={async () => setWhip((await post('/api/producer/whip')) as Whip | null)}>
                  Settings for OBS
                </button>
              ) : (
                <div className="whip">
                  <p className="muted">
                    In OBS, open Settings &gt; Stream, choose the service WHIP and enter these. Video H.264 (baseline profile), audio Opus. The token works for {whip.hours} hours.
                  </p>
                  <label>
                    Server <input readOnly value={whip.server} onFocus={(e) => e.target.select()} />
                  </label>
                  <label>
                    Bearer Token <input id="whip-token" readOnly type="password" value={whip.token} onFocus={(e) => e.target.select()} />
                  </label>
                </div>
              )}
              <h2>Cue the casters</h2>
              <form
                aria-label="Cue"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (await post('/api/producer/cue', { text: cue })) setCue('');
                }}
              >
                <input id="cue" value={cue} onChange={(e) => setCue(e.target.value)} maxLength={200} placeholder="Break in 30 seconds" />
                <p className="controls">
                  <button id="send-cue">Send cue</button>
                  {['Break in 30 seconds', 'Replay coming', 'Wrap up'].map((c) => (
                    <button key={c} type="button" onClick={() => void post('/api/producer/cue', { text: c })}>
                      {c}
                    </button>
                  ))}
                </p>
              </form>
              <h2>Microphones</h2>
              <p className="controls">
                {['caster-1', 'caster-2'].map((c) => (
                  <button
                    key={c}
                    id={`mute-${c}`}
                    onClick={async () => {
                      const next = !muted[c];
                      if (await post('/api/producer/mute', { caster: c, muted: next })) setMuted((m) => ({ ...m, [c]: next }));
                    }}
                  >
                    {muted[c] ? `Unmute ${c}` : `Mute ${c}`}
                  </button>
                ))}
              </p>
            </>
          )}
        </aside>
      </div>
    </main>
  );
}
