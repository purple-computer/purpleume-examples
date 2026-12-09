// useReadingCall: the reading's call as refs and functions, around
// @purpleume/rtc. Used only by ReadingCall.client.vue, which Nuxt renders in
// the browser alone, so the SDK is never loaded during server rendering.
import { Room, type Participant, type RoomEventName } from '@purpleume/rtc';
import { computed, onBeforeUnmount, ref, shallowRef } from 'vue';

import { describeError, SPENDING_LIMIT_NOTE, spendingLimit, type Role } from '~/utils/reading';

// The SDK's Room changes in place. These are the events after which the page
// has something new to show.
const REFRESH_ON: RoomEventName[] = [
  'participantJoined',
  'participantLeft',
  'trackPublished',
  'trackUnpublished',
  'trackSubscribed',
  'trackUnsubscribed',
  'trackMuted',
  'moderation',
  'trackModerationStatus',
  'reconnecting',
  'reconnected',
  'playbackBlocked',
];

export function useReadingCall(readingId: string, role: Role, onChange: () => void) {
  // shallowRef: Vue must not wrap the SDK's objects in proxies. `version`
  // tells the computed values below when the room changed inside.
  const room = shallowRef<Room | null>(null);
  const version = ref(0);
  const joining = ref(false);
  const note = ref('');
  const refresh = () => version.value++;
  const current = () => (version.value >= 0 ? room.value : null);
  const query = `as=${role}`;

  // Called to join and again when a reconnect needs a fresh token.
  async function getToken(): Promise<string> {
    return (await $fetch<{ token: string }>(`/api/readings/${readingId}/token?${query}`, { method: 'POST' })).token;
  }

  async function join(): Promise<void> {
    joining.value = true;
    note.value = '';
    try {
      const r = await Room.connect(await getToken(), { getToken });
      room.value = r;
      for (const event of REFRESH_ON) r.on(event, refresh);
      r.on('disconnected', ({ reason, error }) => {
        room.value = null;
        if (spendingLimit(error)) note.value = SPENDING_LIMIT_NOTE[role];
        else if (reason === 'room_closed') note.value = 'The reading has ended.';
        else if (reason !== 'client_initiated') note.value = `The call ended: ${reason}.`;
        onChange();
      });
      await r.localParticipant.publishCamera();
      await r.localParticipant.publishMicrophone();
      refresh();
    } catch (err) {
      note.value = spendingLimit(err) ? SPENDING_LIMIT_NOTE[role] : describeError(err);
    } finally {
      joining.value = false;
    }
  }

  async function leave(): Promise<void> {
    const r = room.value;
    room.value = null;
    // disconnect() tells the server at once, so the other person sees us leave.
    if (r) await r.disconnect();
  }

  async function end(): Promise<void> {
    await leave();
    await $fetch(`/api/readings/${readingId}/end?${query}`, { method: 'POST' }).catch(() => undefined);
    onChange();
  }

  async function resumePlayback(): Promise<void> {
    await room.value?.resumePlayback();
    refresh();
  }

  const connected = computed(() => current() !== null);
  const reconnecting = computed(() => current()?.state === 'reconnecting');
  const local = computed<Participant | undefined>(() => current()?.localParticipant);
  const peer = computed<Participant | undefined>(() => {
    const r = current();
    return r ? [...r.remoteParticipants.values()][0] : undefined;
  });
  const playbackBlocked = computed(() => (current()?.playbackBlockedElements.length ?? 0) > 0);
  /**
   * The account's moderation is paused (the Free plan's monthly limit, or a
   * sign-up under review): no video is analysed until it resumes.
   */
  const moderationPaused = computed(() => {
    const r = current();
    if (!r) return false;
    return [r.localParticipant, ...r.remoteParticipants.values()].some((p) => p.getPublication('camera')?.moderation === 'paused');
  });

  // Leaving the page leaves the call and turns the camera off.
  onBeforeUnmount(() => void leave());

  return { version, joining, note, connected, reconnecting, local, peer, playbackBlocked, moderationPaused, join, leave, end, resumePlayback };
}
