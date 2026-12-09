'use client';

import { useEffect, useReducer, useRef, useState } from 'react';
import { PurpleumeError, Room } from '@purpleume/rtc';
import type { RoomEventName } from '@purpleume/rtc';

import { PRODUCTS, type Card } from '@/lib/products';
import type { Role } from '@/lib/shop';
import { Media } from './media';

const REFRESH_ON: RoomEventName[] = ['participantJoined', 'participantLeft', 'trackPublished', 'trackUnpublished', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted', 'reconnecting', 'reconnected', 'messagesState', 'playbackBlocked'];

type Comment = { key: number; from: string; identity: string; text: string };

async function getToken(): Promise<string> {
  const res = await fetch('/api/token', { method: 'POST' });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body.token;
}

async function post(path: string, body: unknown): Promise<{ ok: boolean; body: Record<string, unknown> }> {
  const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { ok: res.ok, body: await res.json().catch(() => ({})) };
}

const isHost = (identity: string) => identity.startsWith('host-');

export function Show({ role, name }: { role: Role; name: string }) {
  const [room, setRoom] = useState<Room | null>(null);
  const [status, setStatus] = useState('Connecting...');
  const [card, setCard] = useState<Card | null>(null);
  const [comments, setComments] = useState<Comment[]>([]);
  const [pinned, setPinned] = useState<{ from: string; text: string } | null>(null);
  const [checkout, setCheckout] = useState<Card | null>(null);
  const [note, setNote] = useState('');
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const started = useRef(false);
  const seq = useRef(0);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    let r: Room | undefined;
    (async () => {
      try {
        r = await Room.connect(await getToken(), { getToken, messages: true });
      } catch (err) {
        return setStatus(`Could not join: ${message(err)}`);
      }
      setRoom(r);
      for (const e of REFRESH_ON) r.on(e, refresh);
      r.on('disconnected', ({ reason }) => setStatus(`The show ended for you: ${reason}.`));
      r.on('message', ({ topic, payload, from, participant }) => {
        // The product card comes from your server only: no `from`.
        if (topic === 'product' && !from) {
          const c = parse<Card>(payload);
          if (c) setCard(c);
        }
        if (topic === 'comment' && from) {
          setComments((list) => [...list.slice(-49), { key: ++seq.current, from: participant?.name ?? from.identity, identity: from.identity, text: payload.slice(0, 200) }]);
        }
        // A pin counts only when the host sent it.
        if (topic === 'pin' && from && isHost(from.identity)) setPinned(parse(payload));
      });
      setStatus(role === 'host' ? 'You are live.' : 'Watching.');
      const res = await fetch('/api/show');
      if (res.ok) setCard((await res.json()).card);
      if (role === 'host') {
        try {
          await r.localParticipant.publishCamera();
          await r.localParticipant.publishMicrophone();
        } catch (err) {
          setNote(`Camera or microphone: ${message(err)}`);
        }
      }
    })();
    return () => void r?.disconnect();
  }, [role]);

  if (!room) return <p role="status">{status}</p>;

  const host = [room.localParticipant, ...room.remoteParticipants.values()].find((p) => isHost(p.identity));
  const camera = host?.getPublication('camera');
  const microphone = host?.getPublication('microphone');
  const canComment = room.messagesState === 'open' && room.localParticipant.permissions.canSendMessages;

  async function show(productId: string) {
    const r = await post('/api/show', { productId });
    if (!r.ok) return setNote(String(r.body.error ?? 'Not shown.'));
    // REST messages reach everyone, the host's page too; set it here anyway.
    setCard(r.body.card as Card);
  }

  async function comment(text: string) {
    try {
      await room!.sendMessage(text.slice(0, 200), { topic: 'comment' });
      // Your own messages do not come back to you.
      setComments((list) => [...list.slice(-49), { key: ++seq.current, from: `${name} (you)`, identity: room!.localParticipant.identity, text }]);
    } catch (err) {
      setNote(`Not sent: ${message(err)}`);
    }
  }

  async function pin(c: Comment) {
    const p = { from: c.from, text: c.text };
    await room!.sendMessage(JSON.stringify(p), { topic: 'pin' });
    setPinned(p);
  }

  async function buy(c: Card) {
    const r = await post('/api/buy', { productId: c.id });
    setCheckout(null);
    setNote(r.ok ? `Thank you! Order ${String((r.body.order as { id: string }).id).slice(0, 12)} is placed.` : String(r.body.error ?? 'The order did not go through.'));
  }

  return (
    <main className={role}>
      <p role="status" id="status">
        {room.state === 'reconnecting' ? 'Reconnecting...' : status} {room.remoteParticipants.size + 1} watching
        {note && <span className="note"> {note}</span>}
      </p>
      <div className="layout">
        <section className="player">
          {camera?.track && !camera.muted ? <Media track={camera.track} /> : <div className="no-video">{host ? 'Camera off' : 'The show starts soon'}</div>}
          {host && !host.isLocal && microphone?.track && <Media track={microphone.track} />}
          {pinned && (
            <p className="pinned" id="pinned">
              Pinned: <b>{pinned.from}:</b> {pinned.text}
            </p>
          )}
          {card && (
            <div className="card" id="card">
              <b>{card.name}</b> <span>{price(card)}</span>{' '}
              <span className="stock">{card.stock > 0 ? `${card.stock} left · ${card.sold} sold` : 'Sold out'}</span>{' '}
              {role === 'viewer' && (
                <button id="buy" disabled={card.stock <= 0} onClick={() => setCheckout(card)}>
                  Buy
                </button>
              )}
            </div>
          )}
          {checkout && (
            // A sheet over the video: the stream keeps playing behind it.
            <div className="sheet" role="dialog" aria-label="Checkout">
              <p>
                {checkout.name}, {price(checkout)}
              </p>
              <button id="confirm" onClick={() => void buy(checkout)}>
                Place order (demo)
              </button>{' '}
              <button onClick={() => setCheckout(null)}>Cancel</button>
            </div>
          )}
          {room.playbackBlockedElements.length > 0 && <button onClick={() => void room.resumePlayback().then(refresh)}>Play sound</button>}
        </section>

        <aside>
          {role === 'host' && (
            <section aria-label="Products">
              <h2>Today&apos;s products</h2>
              <ul id="products">
                {PRODUCTS.map((p) => (
                  <li key={p.id}>
                    {p.name} <button onClick={() => void show(p.id)}>{card?.id === p.id ? 'On screen' : 'Show now'}</button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section aria-label="Comments">
            <h2>Comments</h2>
            <ol id="comments">
              {comments.map((c) => (
                // Text is rendered as text: React escapes it.
                <li key={c.key}>
                  <b>{c.from}:</b> {c.text} {role === 'host' && c.identity !== room.localParticipant.identity && <button onClick={() => void pin(c)}>Pin</button>}
                </li>
              ))}
            </ol>
            <CommentBox disabled={!canComment} onSend={comment} />
          </section>
        </aside>
      </div>
    </main>
  );
}

function CommentBox({ disabled, onSend }: { disabled: boolean; onSend: (text: string) => Promise<void> }) {
  const [text, setText] = useState('');
  return (
    <form
      id="comment"
      onSubmit={(e) => {
        e.preventDefault();
        if (!text.trim()) return;
        void onSend(text.trim());
        setText('');
      }}
    >
      <input value={text} onChange={(e) => setText(e.target.value)} maxLength={200} placeholder="Say something" aria-label="Comment" disabled={disabled} /> <button disabled={disabled || !text.trim()}>Send</button>
    </form>
  );
}

/** Prices are in the currency's smallest unit: cents for USD, yen for JPY. */
function price(c: Card): string {
  const format = new Intl.NumberFormat(undefined, { style: 'currency', currency: c.currency.toUpperCase() });
  return format.format(c.price / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2));
}

function parse<T>(payload: string): T | null {
  try {
    return JSON.parse(payload) as T;
  } catch {
    return null;
  }
}

function message(err: unknown): string {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err);
}
