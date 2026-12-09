<script setup lang="ts">
// The fan's call: joins the talent's room with the token of their turn and
// counts down. Rendered in the browser only, so the SDK is never loaded on
// the server.
import { endsAtHere } from '~/utils/clock';

const props = defineProps<{ polledEndsAt: number; offset: number }>();
const emit = defineEmits<{ ended: [note: string] }>();

const { note, tiles, turnEndsAt, playbackBlocked, resumePlayback } = useBoothRoom('/api/token', (why) => emit('ended', why));
const clock = computed(() => endsAtHere(props.polledEndsAt, turnEndsAt.value, props.offset));
</script>

<template>
  <p class="controls" role="status">It is your turn. <TurnCountdown :ends-at="clock.endsAt" :source="clock.source" /></p>
  <p v-if="note" role="alert">{{ note }}</p>
  <p v-if="playbackBlocked" class="controls"><button @click="resumePlayback">Turn on the sound</button></p>
  <BoothTiles :tiles="tiles" />
</template>
