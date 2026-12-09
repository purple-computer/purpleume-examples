import { peerOf } from './store';
import type { Call, EndReason } from './store';
import { findUser } from './users';
import type { User } from './users';

/** What the page needs to know about a call, from one user's side. */
export type CallView = {
  id: string;
  state: Call['state'];
  reason: EndReason | null;
  direction: 'outgoing' | 'incoming';
  peer: { id: string; name: string };
  /** The user ended it themselves. */
  endedByMe: boolean;
};

export function view(call: Call | null, me: User): CallView | null {
  if (!call) return null;
  const peerId = peerOf(call, me.id);
  if (!peerId) return null;
  return {
    id: call.id,
    state: call.state,
    reason: call.reason ?? null,
    direction: call.caller === me.id ? 'outgoing' : 'incoming',
    peer: { id: peerId, name: findUser(peerId)?.name ?? peerId },
    endedByMe: call.endedBy === me.id,
  };
}
