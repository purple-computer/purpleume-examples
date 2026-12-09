import { useReducer } from 'react';
import { useRoomEvent } from '@purpleume/react';

import { addCaption, EMPTY, parseTranscript, type CaptionState } from './captions';

/**
 * The captions of the room since joining. Mount it once, high in the call
 * (Call.tsx), so it listens for the whole call; the room keeps no history.
 */
export function useCaptions(): CaptionState {
  // purpleume:excerpt start
  const [state, dispatch] = useReducer(addCaption, EMPTY);

  // useRoomEvent listens from the moment of joining, so the first captions are
  // not missed, and keeps listening after a reconnect. RoomProvider has
  // the messages option set to true; without it no message arrives.
  useRoomEvent('message', (m) => {
    // Only transcript messages from your server or your captioning
    // participant; parseTranscript drops everything else.
    const caption = parseTranscript(m);
    if (caption) dispatch(caption);
  });
  // purpleume:excerpt end

  return state;
}
