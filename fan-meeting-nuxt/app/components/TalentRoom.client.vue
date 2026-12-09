<script setup lang="ts">
// The talent in the event's room: their camera and microphone for the whole
// event, the fan with the countdown. Rendered in the browser only.
import { endsAtHere } from '~/utils/clock';
import type { Fan } from '~/utils/types';

const props = defineProps<{ current: Fan | null; offset: number }>();
const emit = defineEmits<{ left: [note: string] }>();

const { state, note, tiles, turnEndsAt, playbackBlocked, resumePlayback, leave } = useBoothRoom('/api/host/token', (why) => emit('left', why));
// A message from an earlier turn has an end time before this turn's: the later one wins.
const clock = computed(() => (props.current?.status === 'live' ? endsAtHere(props.current.endsAt, turnEndsAt.value, props.offset) : { endsAt: 0, source: '' }));
</script>

<template>
  <p class="controls">
    <span role="status">{{ state === 'connected' ? 'In the room' : state === 'reconnecting' ? 'Reconnecting...' : 'Connecting...' }}</span>
    <template v-if="current">
      <span>With <strong>{{ current.name }}</strong></span>
      <TurnCountdown :ends-at="clock.endsAt" :source="clock.source" />
    </template>
    <span v-else class="muted">Waiting for the next fan.</span>
    <button @click="leave">Leave</button>
    <button v-if="playbackBlocked" @click="resumePlayback">Turn on the sound</button>
  </p>
  <p v-if="note" role="alert">{{ note }}</p>
  <BoothTiles :tiles="tiles" />
</template>
