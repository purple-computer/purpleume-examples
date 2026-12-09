import { useCallback, useEffect, useRef } from 'react';
import { useMessages } from '@purpleume/react';

/** What daily-react's onAppMessage received: the data and who sent it. */
export interface AppMessageEvent<T> {
  data: T;
  /** The sender's identity (Daily gave a session id); undefined when your server sent it. */
  fromId: string | undefined;
}

/** All of Daily's app messages travel on one topic; give each kind its own if you like. */
export const APP_MESSAGE_TOPIC = 'app-message';

/**
 * daily-react's useAppMessage, on purpleUMe room messages, so components
 * written for Daily keep their calls:
 *
 *   const sendAppMessage = useAppMessage<Hand>({ onAppMessage: (ev) => ... });
 *   sendAppMessage({ raised: true }, '*');
 *
 * `to` is '*' (everyone) or an identity (Daily took a session id). The data
 * is sent as JSON and must fit in 4096 bytes.
 */
export function useAppMessage<T = unknown>({ onAppMessage }: { onAppMessage?: (ev: AppMessageEvent<T>) => void } = {}) {
  // purpleume:excerpt start
  const { messages, send } = useMessages(APP_MESSAGE_TOPIC, { limit: 100 });

  // Each message once, in order, also when several arrive between renders.
  const handled = useRef(-1);
  const handler = useRef(onAppMessage);
  handler.current = onAppMessage;
  useEffect(() => {
    for (const m of messages) {
      if (m.id <= handled.current) continue;
      handled.current = m.id;
      if (m.isLocal) continue; // Daily did not hand you your own messages either
      let data: T;
      try {
        data = JSON.parse(m.payload) as T;
      } catch {
        continue; // not JSON: not one of ours
      }
      handler.current?.({ data, fromId: m.from?.identity });
    }
  }, [messages]);

  // Was: callObject.sendAppMessage(data, to). '*' means everyone; a session
  // id becomes an identity. Rejects when it was not sent (rate_limited, ...).
  return useCallback((data: T, to: string = '*') => send(JSON.stringify(data), to === '*' ? undefined : { to: [to] }), [send]);
  // purpleume:excerpt end
}
