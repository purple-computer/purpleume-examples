import { For, Match, Show, Switch, createSignal, onCleanup, onMount } from 'solid-js';

import { createCall, type Call } from './call.ts';
import { Tile } from './Tile.tsx';

const ROOM_PATTERN = '[a-z0-9][a-z0-9\\-]{2,39}';

function CallScreen(props: { room: string; name: string; onLeave: (reason: string) => void }) {
  // Components run once: the call is created here a single time, and only
  // the parts of the JSX that read a signal or a store value update later.
  const call: Call = createCall(props.room, props.name);
  onMount(() => void call.join());
  // Leaving the screen (Leave, or the page going away) leaves the room.
  onCleanup(() => void call.leave());
  const onPageHide = () => void call.leave();
  window.addEventListener('pagehide', onPageHide);
  onCleanup(() => window.removeEventListener('pagehide', onPageHide));

  const connected = () => call.status() === 'connected';
  return (
    <>
      <div class="controls">
        <button id="mute" type="button" disabled={!connected()} onClick={() => void call.toggleMute('microphone')}>
          {call.self()?.micMuted ? 'Unmute' : 'Mute'}
        </button>
        <button id="camera" type="button" disabled={!connected()} onClick={() => void call.toggleMute('camera')}>
          {call.self()?.cameraMuted ? 'Camera on' : 'Camera off'}
        </button>
        <button id="screen" type="button" disabled={!connected()} onClick={() => void call.toggleScreen()}>
          {call.self()?.screen ? 'Stop sharing' : 'Share screen'}
        </button>
        <button id="leave" type="button" class="secondary" onClick={() => void call.leave().then(() => props.onLeave(call.endReason()))}>
          Leave
        </button>
      </div>
      <Show when={call.status() === 'reconnecting'}>
        <p class="banner">Reconnecting...</p>
      </Show>
      <p id="status" class="status">
        <Switch>
          <Match when={call.status() === 'connecting'}>Connecting to {props.room}...</Match>
          <Match when={call.status() === 'connected'}>In room {props.room}</Match>
          <Match when={call.status() === 'ended'}>
            Left the room{call.endReason() ? `: ${call.endReason()}` : ''}.{' '}
            <a href="#" onClick={(e) => { e.preventDefault(); props.onLeave(call.endReason()); }}>Back</a>
          </Match>
        </Switch>
      </p>
      <Show when={call.error()}>
        <p class="error">{call.error()}</p>
      </Show>
      <div class="grid">
        {/* Each entry of the store keeps its object while it is updated, so For
            keeps its tile: a joining person adds one tile, the others stay as they are. */}
        <For each={Object.values(call.people)}>{(person) => <Tile person={person} />}</For>
      </div>
    </>
  );
}

export function App() {
  const params = new URLSearchParams(location.search);
  const [room, setRoom] = createSignal(params.get('room') ?? 'lobby');
  const [name, setName] = createSignal('');
  const [inCall, setInCall] = createSignal(false);
  const [message, setMessage] = createSignal('');

  return (
    <main>
      <h1>Video call</h1>
      <Show
        when={inCall()}
        fallback={
          <>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setRoom(room().trim().toLowerCase());
                setName(name().trim());
                setInCall(true);
              }}
            >
              <label>
                Room <input id="room" value={room()} onInput={(e) => setRoom(e.currentTarget.value)} required pattern={ROOM_PATTERN} autocomplete="off" />
              </label>
              <label>
                Your name <input id="name" value={name()} onInput={(e) => setName(e.currentTarget.value)} required maxLength={40} autocomplete="nickname" />
              </label>
              <button id="join">Join</button>
            </form>
            <p class="status">{message()}</p>
          </>
        }
      >
        <CallScreen
          room={room()}
          name={name()}
          onLeave={(reason) => {
            setMessage(reason ? `Left the room: ${reason}` : '');
            setInCall(false);
          }}
        />
      </Show>
    </main>
  );
}
