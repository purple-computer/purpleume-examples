<script setup lang="ts">
// The demo app's side of the call screens: it asks the server about calls
// once a second and shows the screen that fits. In your app, ringing may come
// through your push notifications or your WebSocket instead. The .client
// suffix keeps it (and the camera code) out of server rendering.
import type { CallView } from '../../server/lib/view';
import type { User } from '../../server/lib/users';
import type { CallEnd } from './VideoCall.vue';

defineProps<{ matches: User[] }>();

const call = ref<CallView | null>(null);
const note = ref('');
// A call this page has already left, and why, before the server says so.
const left = ref<{ id: string; note: string } | null>(null);

const post = (path: string, body: unknown) => fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

let stop = false;
async function poll(): Promise<void> {
  while (!stop) {
    const res = await fetch('/api/call', { cache: 'no-store' }).catch(() => null);
    if (stop) return;
    if (res?.ok) call.value = ((await res.json()) as { call: CallView | null }).call;
    else if (res?.status === 401) return location.reload();
    await new Promise((r) => setTimeout(r, 1000));
  }
}

// Closing the page ends the call or the ringing.
function bye(): void {
  const c = call.value;
  if (c && c.state !== 'ended') navigator.sendBeacon('/api/call/end', new Blob([JSON.stringify({ id: c.id })], { type: 'application/json' }));
}

onMounted(() => {
  void poll();
  window.addEventListener('pagehide', bye);
});
onBeforeUnmount(() => {
  stop = true;
  window.removeEventListener('pagehide', bye);
});

async function start(to: User): Promise<void> {
  note.value = '';
  const res = await post('/api/call', { to: to.id });
  const body = await res.json().catch(() => ({}));
  if (res.ok) call.value = body.call;
  else if (body.error === 'busy') note.value = `${to.name} is in another call, or you are.`;
  else if (body.error === 'blocked') note.value = `You cannot call ${to.name}.`;
  else note.value = body.error ?? `The server answered ${res.status}.`;
}

async function end(id: string): Promise<void> {
  const res = await post('/api/call/end', { id });
  if (res.ok) call.value = (await res.json()).call;
}

async function accept(id: string): Promise<void> {
  const res = await post('/api/call/accept', { id });
  if (res.ok) call.value = (await res.json()).call;
  else note.value = 'The call is no longer ringing.';
}

async function getToken(id: string): Promise<string> {
  const res = await post('/api/token', { id });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body.token;
}

function onEnded(c: CallView, e: CallEnd): void {
  const words: Record<CallEnd['kind'], string> = {
    peer_left: `${c.peer.name} hung up.`,
    peer_removed: 'The call ended.',
    removed: 'You were removed from the call.',
    failed: `The call ended: ${e.kind === 'failed' ? e.message : ''}`,
  };
  left.value = { id: c.id, note: words[e.kind] };
  // The other side already told the server, except when the connection failed.
  if (e.kind === 'failed') void end(c.id);
}

function onHangUp(c: CallView): void {
  left.value = { id: c.id, note: 'Call ended.' };
  void end(c.id);
}

// VideoCall stays on screen until this is done, so that the other person is
// removed while they are still in the room.
async function report(c: CallView): Promise<void> {
  const res = await post('/api/report', { id: c.id });
  left.value = { id: c.id, note: res.ok ? `You reported ${c.peer.name}. Thank you; the call has ended.` : 'The report did not go through.' };
}

const shown = computed(() => {
  const c = call.value;
  const gone = !!c && left.value?.id === c.id;
  if (c && !gone && c.state === 'ringing') return c.direction === 'incoming' ? 'incoming' : 'outgoing';
  if (c && !gone && c.state === 'active') return 'call';
  return 'list';
});
const status = computed(() => {
  const c = call.value;
  if (note.value) return note.value;
  if (c && left.value?.id === c.id) return left.value.note;
  return c ? endedNote(c) : '';
});

function endedNote(c: CallView): string {
  const name = c.peer.name;
  const outgoing = c.direction === 'outgoing';
  switch (c.reason) {
    case 'canceled':
      return outgoing ? '' : `Missed call from ${name}.`;
    case 'declined':
      return outgoing ? `${name} declined.` : '';
    case 'missed':
      return outgoing ? `${name} did not answer.` : `Missed call from ${name}.`;
    case 'hung_up':
      return c.endedByMe ? 'Call ended.' : `${name} hung up.`;
    case 'lost':
      return 'The call ended: the connection was lost.';
    case 'reported':
      return c.endedByMe ? `You reported ${name}.` : 'The call ended.';
    case 'moderation':
      return 'The call was ended because of the video.';
    default:
      return '';
  }
}
</script>

<template>
  <IncomingCall v-if="call && shown === 'incoming'" :caller-name="call.peer.name" @accept="accept(call.id)" @decline="end(call.id)" />
  <OutgoingCall v-else-if="call && shown === 'outgoing'" :callee-name="call.peer.name" @cancel="end(call.id)" />
  <VideoCall
    v-else-if="call && shown === 'call'"
    :key="call.id"
    :peer-name="call.peer.name"
    :get-token="() => getToken(call!.id)"
    :on-report="() => report(call!)"
    @hang-up="onHangUp(call)"
    @ended="(e) => onEnded(call!, e)"
  />
  <template v-else>
    <p class="note" role="status">{{ status }}</p>
    <h2>Your matches</h2>
    <ul class="matches">
      <li v-for="m in matches" :key="m.id">
        {{ m.name }} <button type="button" @click="start(m)">Video call</button>
      </li>
    </ul>
  </template>
</template>
