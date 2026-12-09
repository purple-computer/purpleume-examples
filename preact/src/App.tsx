// The name screen. People arrive from a link such as /?room=support-42 and
// type only their name. While they do, the page measures the round trip to
// purpleUMe with the SDK's small rtt entry point (a few kB), not the whole SDK.
import { signal } from '@preact/signals';
import { listRegions, measureRtt } from '@purpleume/rtc/rtt';
import { useEffect } from 'preact/hooks';

import { describeRtt, roomFromLink } from './helpers.ts';

// Module-level signals: the whole page is one screen, so the state can live here.
const room = signal(roomFromLink(location.search) || 'lobby');
const name = signal('');
// The call view, and the SDK it imports, download when the visitor presses Join.
const CallView = signal<typeof import('./Call.tsx').Call | null>(null);
const network = signal('Checking the network...');
const message = signal('');

/** The best round trip among the edges of the region (where the SDK connects). */
async function checkNetwork(): Promise<void> {
  try {
    const [region] = await listRegions();
    const targets = region ? [...region.edges, ...(region.edges.length ? [] : region.cores)] : [];
    const results = await Promise.all(
      targets.map((t) => measureRtt({ pingUrl: t.pingUrl }, { samples: 3 }).then((r) => ({ name: t.name, rttMs: r.rttMs }), () => null)),
    );
    const best = results.filter((r) => r !== null).sort((a, b) => a.rttMs - b.rttMs)[0] ?? null;
    network.value = describeRtt(best);
  } catch {
    network.value = describeRtt(null);
  }
}

export function App() {
  useEffect(() => void checkNetwork(), []);

  const Call = CallView.value;
  if (Call) {
    return (
      <main>
        <Call
          room={room.value}
          name={name.value}
          onLeave={(reason) => {
            message.value = reason ? `Left the room: ${reason}` : 'You left the call.';
            CallView.value = null;
          }}
        />
      </main>
    );
  }
  return (
    <main>
      <h1>Join the call</h1>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          room.value = room.value.trim().toLowerCase();
          name.value = name.value.trim();
          message.value = 'Loading the call...';
          import('./Call.tsx').then(
            (m) => {
              message.value = '';
              CallView.value = m.Call;
            },
            () => (message.value = 'Could not load the call. Check the connection and try again.'),
          );
        }}
      >
        <label>
          Room <input id="room" value={room} onInput={(e) => (room.value = e.currentTarget.value)} required pattern="[a-z0-9][a-z0-9\-]{2,39}" autocomplete="off" />
        </label>
        <label>
          Your name <input id="name" value={name} onInput={(e) => (name.value = e.currentTarget.value)} required maxLength={40} autocomplete="nickname" />
        </label>
        <button id="join">Join</button>
      </form>
      {/* A signal passed as a child updates this text node without re-rendering App. */}
      <p id="network" class="status">{network}</p>
      <p class="status">{message}</p>
    </main>
  );
}
