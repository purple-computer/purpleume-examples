'use client';

import { useEffect, useReducer, useRef, useState } from 'react';
import { PurpleumeError, Room } from '@purpleume/rtc';
import type { RoomEventName, RoomMessageEvent } from '@purpleume/rtc';

import type { Target } from '@/lib/program';

// The room object changes in place; after these events there is something new to show.
const REFRESH_ON: RoomEventName[] = ['participantJoined', 'participantLeft', 'trackPublished', 'trackUnpublished', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted', 'reconnecting', 'reconnected', 'messagesState', 'playbackBlocked'];

/** A token for the stage or a booth. The server picks the room and the grants. */
async function tokenFor(target: Target): Promise<string> {
  const res = await fetch('/api/token', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ target }) });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body.token;
}

/**
 * Joins the room of `target` while the component is on the page and leaves
 * it when the component goes away: moving from the stage to a booth is a
 * disconnect and a new connection with a new token.
 */
export function useRoom(target: Target, onMessage: (m: RoomMessageEvent) => void, publish: (room: Room) => Promise<void>) {
  const [room, setRoom] = useState<Room | null>(null);
  const [status, setStatus] = useState('Connecting...');
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const handlers = useRef({ onMessage, publish });
  handlers.current = { onMessage, publish };

  useEffect(() => {
    let cancelled = false;
    let r: Room | undefined;
    // Started on the next tick: React's development mode mounts twice, and
    // the first mount is gone before the timer fires.
    const timer = setTimeout(async () => {
      try {
        const getToken = () => tokenFor(target);
        r = await Room.connect(await getToken(), { getToken, messages: true });
      } catch (err) {
        if (!cancelled) setStatus(`Could not join: ${message(err)}`);
        return;
      }
      if (cancelled) return void r.disconnect();
      for (const e of REFRESH_ON) r.on(e, refresh);
      r.on('message', (m) => handlers.current.onMessage(m));
      r.on('disconnected', ({ reason }) => {
        if (!cancelled) setStatus(reason === 'client_initiated' ? 'You left.' : `Disconnected: ${reason}.`);
        setRoom(null);
      });
      setRoom(r);
      setStatus('');
      try {
        await handlers.current.publish(r);
      } catch (err) {
        setStatus(`Camera or microphone: ${message(err)}`);
      }
      refresh();
    }, 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      void r?.disconnect();
    };
  }, [target]);

  return { room, status, setStatus, refresh };
}

export function message(err: unknown): string {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err);
}

export function parse<T>(payload: string): T | null {
  try {
    return JSON.parse(payload) as T;
  } catch {
    return null;
  }
}
