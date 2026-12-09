import { createContext, useContext, useEffect, useReducer, useRef, useState, type ReactNode } from 'react';
import { useLocalParticipant, useMicrophone, useParticipants, useRoom, useRoomEvent } from '@purpleume/react';

import { EMPTY, parseSpeaking, SPEAKING_TOPIC, speakersReducer, speakingPayload, type Speakers } from './speaking';
import { useSpeaking } from './useSpeaking';

const SpeakersContext = createContext<Speakers>(EMPTY);
const MutedTalkContext = createContext(false);

// purpleume:excerpt start
// Each page measures only its own microphone and tells the others when its
// person starts or stops speaking, with a room message on the "speaking"
// topic. Nobody analyses anybody else's audio.
export function SpeakersProvider({ children }: { children: ReactNode }) {
  const { room } = useRoom();
  const me = useLocalParticipant();
  const participants = useParticipants();
  const microphone = useMicrophone();
  // Capture restarted: re-render to meter the new browser track.
  const [, setRestarts] = useState(0);
  useRoomEvent('trackRestarted', () => setRestarts((n) => n + 1));
  const { speaking, heard } = useSpeaking(microphone.track?.track?.mediaStreamTrack, microphone.muted);
  const [speakers, dispatch] = useReducer(speakersReducer, EMPTY);
  const latest = useRef(speaking);
  latest.current = speaking;
  const tell = (to?: string) => {
    if (!room || room.messagesState !== 'open') return;
    const options = to ? { topic: SPEAKING_TOPIC, to } : { topic: SPEAKING_TOPIC };
    room.sendMessage(speakingPayload(latest.current), options).catch(() => {});
  };
  // Only changes are sent, not every level reading.
  useEffect(() => {
    if (me) dispatch({ type: 'speaking', identity: me.identity, speaking, at: Date.now() });
    tell();
  }, [speaking, me?.identity]);
  // Someone who joins mid-sentence learns it at once.
  useRoomEvent('participantJoined', (e) => latest.current && tell(e.participant.identity));
  useRoomEvent('messagesState', (e) => e.state === 'open' && latest.current && tell());
  useRoomEvent('message', (m) => {
    // `from` is set by the server: a page can only speak for itself.
    if (m.topic !== SPEAKING_TOPIC || !m.from) return;
    const flag = parseSpeaking(m.payload);
    if (flag !== null) dispatch({ type: 'speaking', identity: m.from.identity, speaking: flag, at: m.sentAt });
  });
  useRoomEvent('participantLeft', (e) => dispatch({ type: 'gone', identity: e.participant.identity }));
  // A muted or missing microphone cannot be heard, even if "quiet" was lost.
  useEffect(() => {
    for (const p of participants) if (!p.isLocal && (!p.microphone || p.microphone.muted)) dispatch({ type: 'gone', identity: p.identity });
  }, [participants]);
  // purpleume:excerpt end

  return (
    <SpeakersContext.Provider value={speakers}>
      <MutedTalkContext.Provider value={heard && microphone.muted}>{children}</MutedTalkContext.Provider>
    </SpeakersContext.Provider>
  );
}

/** Who speaks now, and when each person last spoke. */
export function useSpeakers(): Speakers {
  return useContext(SpeakersContext);
}

/** You are talking into a muted microphone. */
export function useTalkingWhileMuted(): boolean {
  return useContext(MutedTalkContext);
}
