import { createContext, useContext, useEffect, useReducer, useRef, type ReactNode } from 'react';
import { useLocalParticipant, useRoom, useRoomEvent } from '@purpleume/react';
import type { ConnectionQuality } from '@purpleume/rtc';

import { HEARTBEAT_MS, parseReport, QUALITY_TOPIC, reportPayload, reportsReducer, type Reports } from './quality';

// purpleume:excerpt start
// The SDK measures the quality of your own connection (the connectionQuality
// event, and connectionQuality of your own participant). To show everyone's,
// each page tells the others its own quality with a room message.
const ReportsContext = createContext<Reports>({});

export function QualityProvider({ children }: { children: ReactNode }) {
  const { room } = useRoom();
  const me = useLocalParticipant();
  const mine = me?.connectionQuality;
  const [reports, dispatch] = useReducer(reportsReducer, {});

  // Send our quality: to everyone, or to one newcomer.
  const latest = useRef<ConnectionQuality | undefined>(undefined);
  latest.current = mine;
  const tell = (to?: string) => {
    const q = latest.current;
    if (!room || !q || room.messagesState !== 'open') return;
    room.sendMessage(reportPayload(q), to ? { topic: QUALITY_TOPIC, to } : { topic: QUALITY_TOPIC }).catch(() => {});
  };

  // When it changes, and every HEARTBEAT_MS for late joiners and missed messages.
  useEffect(() => {
    tell();
    const t = setInterval(tell, HEARTBEAT_MS);
    return () => clearInterval(t);
  }, [room, mine]);
  useRoomEvent('messagesState', (e) => e.state === 'open' && tell());
  useRoomEvent('participantJoined', (e) => tell(e.participant.identity));

  useRoomEvent('message', (m) => {
    // `from` is set by the server, so a page can only report for itself.
    // Messages without `from` came from your server through the REST API.
    if (m.topic !== QUALITY_TOPIC || !m.from) return;
    const quality = parseReport(m.payload);
    if (quality) dispatch({ type: 'report', identity: m.from.identity, quality });
  });
  useRoomEvent('participantLeft', (e) => dispatch({ type: 'left', identity: e.participant.identity }));

  return <ReportsContext.Provider value={reports}>{children}</ReportsContext.Provider>;
}
// purpleume:excerpt end

/** What the participant last reported; undefined until their first report. */
export function useReportedQuality(identity: string): ConnectionQuality | undefined {
  return useContext(ReportsContext)[identity];
}

/** Every report, for the panel. */
export function useReports(): Reports {
  return useContext(ReportsContext);
}
