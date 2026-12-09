// useInterviewRoom: the interview's room as refs and functions, around
// @purpleume/rtc. Used only by the .client.vue components, which Nuxt renders
// in the browser alone, so the SDK is never loaded during server rendering.
import { Room, type Participant, type RoomEventName, type Track } from '@purpleume/rtc';
import { computed, onBeforeUnmount, ref, shallowRef } from 'vue';

import { describeError } from '~/utils/errors';

/** What a tile needs to know about one person in the room. */
export interface Person {
  identity: string;
  name: string;
  isLocal: boolean;
  camera: Track | undefined;
  /** Played for remote people only. */
  microphone: Track | undefined;
  micMuted: boolean;
}

/** One line of panel chat. */
export interface PanelLine {
  id: number;
  from: string;
  payload: string;
  isLocal: boolean;
}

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
  'trackEnded',
  'reconnecting',
  'reconnected',
  'playbackBlocked',
  'messagesState',
];

function personOf(p: Participant): Person {
  const camera = p.getPublication('camera');
  const mic = p.getPublication('microphone');
  return {
    identity: p.identity,
    name: p.name ?? p.identity,
    isLocal: p.isLocal,
    camera: camera && !camera.muted ? camera.track : undefined,
    microphone: mic && !mic.muted ? mic.track : undefined,
    micMuted: mic?.muted ?? false,
  };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function useInterviewRoom(options: {
  /** Called to join, and again when a reconnect needs a fresh token. */
  getToken: () => Promise<string>;
  /** Panel chat: interviewers only. */
  messages: boolean;
  onEnd: (note: string) => void;
}) {
  // shallowRef: Vue must not wrap the SDK's objects in proxies. `version`
  // tells the computed values below when the room changed inside.
  const room = shallowRef<Room | null>(null);
  const version = ref(0);
  const state = ref<'idle' | 'connecting' | 'connected' | 'reconnecting'>('idle');
  const note = ref('');
  const lines = ref<PanelLine[]>([]);
  let lineId = 0;
  const refresh = () => version.value++;

  async function join(): Promise<void> {
    state.value = 'connecting';
    try {
      const r = await Room.connect(await options.getToken(), { getToken: options.getToken, messages: options.messages });
      room.value = r;
      for (const e of REFRESH_ON) r.on(e, refresh);
      r.on('reconnecting', () => (state.value = 'reconnecting'));
      r.on('reconnected', () => (state.value = 'connected'));
      r.on('limitExceeded', (e) => (note.value = e.message));
      r.on('message', (m) => {
        // Only panel lines from interviewers. A line without `from` came
        // from your server through the REST API.
        if (m.topic !== PANEL_TOPIC || !m.from || !isInterviewer(m.from.identity)) return;
        lines.value = [...lines.value, { id: ++lineId, from: m.participant?.name ?? m.from.identity, payload: m.payload, isLocal: false }].slice(-200);
      });
      r.on('disconnected', ({ reason, error }) => {
        room.value = null;
        state.value = 'idle';
        options.onEnd(
          reason === 'client_initiated'
            ? 'You left the interview.'
            : reason === 'kicked'
              ? 'You were removed from the interview.'
              : error
                ? describeError(error)
                : `The interview ended: ${reason}.`,
        );
      });
      state.value = 'connected';
      refresh();
      await r.localParticipant.publishCamera().catch((err) => (note.value = `Camera: ${describeError(err)}`));
      await r.localParticipant.publishMicrophone().catch((err) => (note.value = `Microphone: ${describeError(err)}`));
      refresh();
    } catch (err) {
      await room.value?.disconnect();
      room.value = null;
      state.value = 'idle';
      options.onEnd(describeError(err));
    }
  }

  /** The room, read so that a computed value follows its changes. */
  const current = () => (version.value >= 0 ? room.value : null);
  const everyone = computed<Participant[]>(() => {
    const r = current();
    return r ? [r.localParticipant, ...r.remoteParticipants.values()] : [];
  });

  // The recorder is a participant too; it publishes nothing and gets no tile.
  const people = computed<Person[]>(() => everyone.value.filter((p) => p.identity !== RECORDER_IDENTITY).map(personOf));
  const recording = computed(() => everyone.value.some((p) => p.identity === RECORDER_IDENTITY));
  const micMuted = computed(() => current()?.localParticipant.getPublication('microphone')?.muted ?? false);
  const playbackBlocked = computed(() => (current()?.playbackBlockedElements.length ?? 0) > 0);

  /** The other interviewers in the room, or null when there are none. */
  const panelTo = computed(() => {
    const r = current();
    return r ? panelRecipients(everyone.value.map((p) => p.identity), r.localParticipant.identity) : null;
  });
  const canSend = computed(() => {
    const r = current();
    return Boolean(r && r.localParticipant.permissions.canSendMessages && r.messagesState === 'open');
  });

  /** Sends a panel line to the other interviewers only. */
  async function send(text: string): Promise<void> {
    const r = room.value;
    const to = panelTo.value;
    // No other interviewer: nothing is sent (without `to` it would reach everyone).
    if (!r || !to) return;
    try {
      await r.sendMessage(text, { topic: PANEL_TOPIC, to });
    } catch (err) {
      // Right after the messages open, the first send can still come back
      // as not_connected: send it once more.
      if ((err as { code?: string }).code !== 'not_connected') throw err;
      await wait(500);
      await r.sendMessage(text, { topic: PANEL_TOPIC, to });
    }
    lines.value = [...lines.value, { id: ++lineId, from: 'You', payload: text, isLocal: true }].slice(-200);
  }

  async function toggleMicrophone(): Promise<void> {
    const r = room.value;
    if (!r) return;
    await r.localParticipant.setMuted('microphone', !micMuted.value).catch((err) => (note.value = describeError(err)));
    refresh();
  }

  /** Some browsers play sound only after a click: call this from the click itself. */
  function resumePlayback(): void {
    void room.value?.resumePlayback().then(refresh);
  }

  async function leave(): Promise<void> {
    await room.value?.disconnect();
  }

  // Navigating away (the back button, another page) leaves the room.
  onBeforeUnmount(() => void room.value?.disconnect());

  return { state, note, people, recording, micMuted, playbackBlocked, lines, panelTo, canSend, join, send, toggleMicrophone, resumePlayback, leave };
}
