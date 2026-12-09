import { useMemo, useState, type FormEvent } from 'react';
import { RoomAudio, RoomProvider } from '@purpleume/react';

import { describe } from './describe';
import { LobbyScreen } from './LobbyScreen';
import { codeFromHash, createLobby, join, teamToken, tokenSource, type Session } from './session';
import { TeamScreen } from './TeamScreen';

interface Team {
  match: string;
  room: string;
  team: 'a' | 'b';
  firstToken: string | undefined;
}

export function App() {
  const [code, setCode] = useState(() => codeFromHash(location.hash));
  const [session, setSession] = useState<Session | null>(null);
  const [team, setTeam] = useState<Team | null>(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const lobbyToken = useMemo(() => (session ? tokenSource(session) : null), [session]);
  // The team room's token: the first one once, then a new one for reconnects.
  const teamTokenSource = useMemo(() => {
    if (!session || !team) return null;
    let first = team.firstToken;
    return async () => {
      const t = first ?? (await teamToken(session, team.match)).token;
      first = undefined;
      return t;
    };
  }, [session, team]);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setStatus('');
    try {
      await work();
    } catch (err) {
      setStatus(describe(err as Error));
    } finally {
      setBusy(false);
    }
  }

  /** The server posted the match into the lobby: leave the lobby room, join the team's voice room. */
  async function onMatch(match: string) {
    if (!session) return;
    try {
      const r = await teamToken(session, match);
      setTeam({ match, room: r.room, team: r.team, firstToken: r.token });
    } catch (err) {
      setStatus(describe(err as Error));
    }
  }

  const ended = (why: string) => {
    setSession(null);
    setTeam(null);
    setStatus(why);
  };

  if (session && team && teamTokenSource) {
    return (
      <main>
        <RoomProvider key={team.room} getToken={teamTokenSource} onError={(e) => ended(describe(e))} onDisconnected={(r) => ended(`Left the team room: ${r}`)}>
          <TeamScreen team={team.team} />
          <RoomAudio />
        </RoomProvider>
      </main>
    );
  }

  if (session && lobbyToken) {
    return (
      <main>
        {/* Mounting the provider joins the lobby; unmounting it (match start) leaves. */}
        <RoomProvider
          key={session.lobby}
          getToken={lobbyToken}
          // Messages for Ready and picks; small tiles get small layers (adaptive stream).
          options={{ messages: true, adaptiveStream: true }}
          onError={(e) => ended(describe(e))}
          onDisconnected={(reason) => ended(reason === 'kicked' ? 'You were removed from the lobby.' : `Left the lobby: ${reason}`)}
        >
          <LobbyScreen session={session} onMatch={onMatch} />
        </RoomProvider>
      </main>
    );
  }

  function onCreate() {
    void run(async () => {
      const made = await createLobby();
      history.replaceState(null, '', `#lobby=${made}`);
      setCode(made);
    });
  }

  function onJoin(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get('name'));
    void run(async () => setSession(await join(code!, name)));
  }

  return (
    <main>
      <h1>Game lobby</h1>
      {!code ? (
        <button id="create" onClick={onCreate} disabled={busy}>
          Create a lobby
        </button>
      ) : (
        <>
          <p>
            Lobby link: <input id="lobby-link" className="wide" readOnly value={location.href} onFocus={(e) => e.currentTarget.select()} />
          </p>
          <form onSubmit={onJoin}>
            <label>
              Player name <input id="name" name="name" required maxLength={24} />
            </label>
            <button id="join" disabled={busy}>Enter the lobby</button>
          </form>
        </>
      )}
      <p role="status" id="status">{status}</p>
    </main>
  );
}
