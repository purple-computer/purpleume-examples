import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMessages } from '@purpleume/react';

import { decodeChat, encodeChat, shouldSendTyping, TOPICS, typingNow } from './wire';

export interface ChatLine {
  id: number;
  text: string;
  /** The sender's identity, set by purpleUMe; undefined for your server's notices. */
  from: string | undefined;
  isLocal: boolean;
  sentAt: number;
}

/**
 * Everything the data channels used to do, on room messages: chat to everyone,
 * typing notices, and a wave to one identity. Mount it once for the call:
 * messages are not stored, each hook starts empty when it mounts.
 */
export function useWire(self: string) {
  // purpleume:excerpt start
  // One hook per topic. Each returns what arrived on its topic and a send
  // that publishes on it: no offer, answer or ICE relay, no per-peer loop.
  const chat = useMessages(TOPICS.chat, { limit: 300 });
  const typing = useMessages(TOPICS.typing, { limit: 50 });
  const wave = useMessages(TOPICS.wave, { limit: 20 });

  // Was: for (const conn of Object.values(conns)) conn.send({ type: 'chat', text })
  const sendChat = useCallback((text: string) => chat.send(encodeChat(text)), [chat]);

  // Was: a throttled { type: 'typing' } on every data channel.
  const lastTyping = useRef(0);
  const sendTyping = useCallback(() => {
    const now = Date.now();
    if (!typing.canSend || !shouldSendTyping(lastTyping.current, now)) return;
    lastTyping.current = now;
    typing.send('1').catch(() => {}); // a lost notice does not matter
  }, [typing]);

  // Was: conns[peerId].send({ type: 'wave' }). `to` reaches that identity only.
  const sendWave = useCallback((identity: string) => wave.send('1', { to: [identity] }), [wave]);
  // purpleume:excerpt end

  const lines = useMemo<ChatLine[]>(
    () =>
      chat.messages.flatMap((m) => {
        const body = decodeChat(m.payload);
        return body ? [{ id: m.id, text: body.text, from: m.from?.identity, isLocal: m.isLocal, sentAt: m.sentAt }] : [];
      }),
    [chat.messages],
  );

  // Who is typing: re-evaluated each second, so the line goes away by itself.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const typingIdentities = useMemo(
    () => typingNow(typing.messages.flatMap((m) => (m.from ? [{ identity: m.from.identity, at: m.sentAt }] : [])), self, now),
    [typing.messages, self, now],
  );

  // Waves sent to you: the newest one, for a short highlight on the tile.
  const lastWave = wave.messages.filter((m) => !m.isLocal && m.from).at(-1);

  return {
    lines,
    canSend: chat.canSend,
    messagesState: chat.state,
    sendChat,
    sendTyping,
    sendWave,
    typingIdentities,
    lastWave: lastWave ? { id: lastWave.id, from: lastWave.from!.identity, sentAt: lastWave.sentAt } : undefined,
  };
}
