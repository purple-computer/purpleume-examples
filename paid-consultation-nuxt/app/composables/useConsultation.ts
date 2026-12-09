// useConsultation: one booking's status, a clock for the countdown, and the
// call, as refs and functions. Used only by Consultation.client.vue, which
// Nuxt renders in the browser alone, so the SDK is never loaded during server
// rendering.
import { PurpleumeError, Room, type RoomEventName } from '@purpleume/rtc';
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';

import type { BookingView } from '~~/server/lib/views';

import { tokenError } from '../utils/booking';
import { errorText } from '../utils/format';

export type Role = 'consultant' | 'client';

// The room object changes in place. These are the events after which the page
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

export const SPENDING_LIMIT_NOTE: Record<Role, string> = {
  consultant: 'The call is not available: your purpleUMe account reached its monthly spending limit. Raise the limit in the dashboard, then join again.',
  client: 'The call is not available right now: this site reached its monthly spending limit. Please contact the consultant.',
};

/** Joins are refused, and open rooms closed, once the account reaches its spending limit. */
export function spendingLimit(err: unknown): boolean {
  return err instanceof PurpleumeError && (err.reason === 'spending_limit' || err.limit === 'spending_limit');
}

/**
 * The account's moderation is paused (the Free plan's monthly limit, or a
 * sign-up under review): no video is analysed until it resumes. See the README.
 */
export function moderationPaused(room: Room): boolean {
  const people = [room.localParticipant, ...room.remoteParticipants.values()];
  return people.some((p) => p.getPublication('camera')?.moderation === 'paused');
}

export function useConsultation(bookingId: string, role: Role) {
  const view = ref<BookingView | null>(null);
  const error = ref('');
  const note = ref('');
  // shallowRef: Vue must not wrap the SDK's objects in proxies. `version`
  // tells the template when the room changed inside.
  const room = shallowRef<Room | null>(null);
  const version = ref(0);
  const joining = ref(false);
  const now = ref(Date.now());
  // The server's clock minus this computer's, so that the countdown is right
  // even when this computer's clock is not.
  let skew = 0;
  const base = `/api/bookings/${bookingId}`;
  const refresh = () => version.value++;

  async function load(): Promise<void> {
    try {
      const body = await $fetch<BookingView>(base, { query: { as: role } });
      skew = body.now - Date.now();
      view.value = body;
      error.value = '';
    } catch (err) {
      if ((err as { statusCode?: number }).statusCode !== 429) error.value = errorText(err);
    }
  }

  // Asked often while the payment is pending (the webhook may arrive any
  // second), and every 20 seconds after that. Each request also lets the
  // server close rooms whose time is over.
  let poll: ReturnType<typeof setTimeout> | undefined;
  let tick: ReturnType<typeof setInterval> | undefined;
  let stopped = false;
  async function loop(): Promise<void> {
    await load();
    if (!stopped) poll = setTimeout(loop, view.value?.status === 'pending' ? 3000 : 20_000);
  }

  // The SDK calls it again by itself (getToken) when it has to reconnect.
  async function getToken(): Promise<string> {
    try {
      const body = await $fetch<{ token: string }>(`${base}/token`, { method: 'POST', query: { as: role } });
      return body.token;
    } catch (err) {
      const e = err as { data?: { error?: string }; statusCode?: number };
      throw new Error(tokenError(e.data?.error, e.statusCode));
    }
  }

  async function join(): Promise<void> {
    joining.value = true;
    note.value = '';
    try {
      const r = await Room.connect(await getToken(), { getToken });
      room.value = r;
      for (const event of REFRESH_ON) r.on(event, refresh);
      r.on('disconnected', ({ reason, error: err }) => {
        room.value = null;
        if (spendingLimit(err)) note.value = SPENDING_LIMIT_NOTE[role];
        else if (reason === 'room_closed') note.value = 'The consultation has ended.';
        else if (reason !== 'client_initiated') note.value = `The call ended: ${reason}.`;
      });
      await r.localParticipant.publishCamera();
      await r.localParticipant.publishMicrophone();
      refresh();
    } catch (err) {
      if (spendingLimit(err)) note.value = SPENDING_LIMIT_NOTE[role];
      else note.value = err instanceof PurpleumeError ? `${err.code}: ${err.message}` : errorText(err);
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

  async function resumePlayback(): Promise<void> {
    await room.value?.resumePlayback();
    refresh();
  }

  // At the end the page leaves by itself. The server closes the room as well
  // (server/lib/close-rooms.ts), for anyone whose page does not.
  watch(now, (t) => {
    if (room.value && view.value && t >= view.value.end) {
      void leave();
      note.value = 'The consultation has ended.';
    }
  });

  onMounted(() => {
    void loop();
    // Ticks every second for the countdown.
    tick = setInterval(() => (now.value = Date.now() + skew), 1000);
  });

  // Leaving the page leaves the call and turns the camera off.
  onBeforeUnmount(() => {
    stopped = true;
    clearTimeout(poll);
    clearInterval(tick);
    void room.value?.disconnect();
  });

  return { view, error, note, room, version, joining, now, join, leave, resumePlayback };
}
