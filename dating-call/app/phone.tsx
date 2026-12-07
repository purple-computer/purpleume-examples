'use client';

import { useEffect, useRef, useState } from 'react';

import { IncomingCall, OutgoingCall, VideoCall } from '@/components';
import type { CallEnd } from '@/components';
import type { CallView } from '@/lib/server';
import type { User } from '@/lib/users';

// The demo app's side of the call screens: it asks the server about calls
// once a second and shows the screen that fits. In your app, ringing may come
// through your push notifications or your WebSocket instead.

async function post(path: string, body: unknown): Promise<Response> {
  return fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
}

export function Phone({ matches }: { matches: User[] }) {
  const [call, setCall] = useState<CallView | null>(null);
  const [note, setNote] = useState('');
  // Calls this page has already left, and why, before the server says so.
  const [left, setLeft] = useState<{ id: string; note: string } | null>(null);
  const current = useRef<CallView | null>(null);

  useEffect(() => {
    let stop = false;
    async function poll() {
      while (!stop) {
        const res = await fetch('/api/call', { cache: 'no-store' }).catch(() => null);
        if (res?.ok) {
          const body = (await res.json()) as { call: CallView | null };
          current.current = body.call;
          setCall(body.call);
        } else if (res?.status === 401) {
          location.reload();
          return;
        }
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
    void poll();
    // Closing the page ends the call or the ringing.
    const bye = () => {
      const c = current.current;
      if (c && c.state !== 'ended') navigator.sendBeacon('/api/call/end', new Blob([JSON.stringify({ id: c.id })], { type: 'application/json' }));
    };
    window.addEventListener('pagehide', bye);
    return () => {
      stop = true;
      window.removeEventListener('pagehide', bye);
    };
  }, []);

  async function start(to: User) {
    setNote('');
    const res = await post('/api/call', { to: to.id });
    const body = await res.json().catch(() => ({}));
    if (res.ok) return setCall(body.call);
    if (body.error === 'busy') return setNote(`${to.name} is in another call, or you are.`);
    if (body.error === 'blocked') return setNote(`You cannot call ${to.name}.`);
    setNote(body.error ?? `The server answered ${res.status}.`);
  }

  async function end(id: string) {
    const res = await post('/api/call/end', { id });
    if (res.ok) setCall((await res.json()).call);
  }

  async function accept(id: string) {
    const res = await post('/api/call/accept', { id });
    if (res.ok) setCall((await res.json()).call);
    else setNote('The call is no longer ringing.');
  }

  function onEnded(c: CallView, e: CallEnd) {
    const words: Record<CallEnd['kind'], string> = {
      peer_left: `${c.peer.name} hung up.`,
      peer_removed: 'The call ended.',
      removed: 'You were removed from the call.',
      failed: `The call ended: ${e.kind === 'failed' ? e.message : ''}`,
    };
    setLeft({ id: c.id, note: words[e.kind] });
    // The other side already told the server, except when the connection failed.
    if (e.kind === 'failed') void end(c.id);
  }

  // VideoCall stays on screen until this is done, so that the other person is
  // removed while they are still in the room.
  async function report(c: CallView) {
    const res = await post('/api/report', { id: c.id });
    setLeft({ id: c.id, note: res.ok ? `You reported ${c.peer.name}. Thank you; the call has ended.` : 'The report did not go through.' });
  }

  const gone = call && left?.id === call.id;

  if (call && !gone && call.state === 'ringing') {
    return call.direction === 'incoming' ? (
      <IncomingCall callerName={call.peer.name} onAccept={() => void accept(call.id)} onDecline={() => void end(call.id)} />
    ) : (
      <OutgoingCall calleeName={call.peer.name} onCancel={() => void end(call.id)} />
    );
  }

  if (call && !gone && call.state === 'active') {
    return (
      <VideoCall
        key={call.id}
        peerName={call.peer.name}
        getToken={async () => {
          const res = await post('/api/token', { id: call.id });
          const body = await res.json();
          if (!res.ok) throw new Error(body.error);
          return body.token;
        }}
        onHangUp={() => {
          setLeft({ id: call.id, note: 'Call ended.' });
          void end(call.id);
        }}
        onReport={() => report(call)}
        onEnded={(e) => onEnded(call, e)}
      />
    );
  }

  return (
    <>
      <p className="note" role="status">
        {note || (gone ? left.note : call ? endedNote(call) : '')}
      </p>
      <h2>Your matches</h2>
      <ul className="matches">
        {matches.map((m) => (
          <li key={m.id}>
            {m.name} <button onClick={() => void start(m)}>Video call</button>
          </li>
        ))}
      </ul>
    </>
  );
}

function endedNote(call: CallView): string {
  const name = call.peer.name;
  const outgoing = call.direction === 'outgoing';
  switch (call.reason) {
    case 'canceled':
      return outgoing ? '' : `Missed call from ${name}.`;
    case 'declined':
      return outgoing ? `${name} declined.` : '';
    case 'missed':
      return outgoing ? `${name} did not answer.` : `Missed call from ${name}.`;
    case 'hung_up':
      return call.endedByMe ? 'Call ended.' : `${name} hung up.`;
    case 'lost':
      return 'The call ended: the connection was lost.';
    case 'reported':
      return call.endedByMe ? `You reported ${name}.` : 'The call ended.';
    case 'moderation':
      return 'The call was ended because of the video.';
    default:
      return '';
  }
}
