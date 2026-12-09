<script setup lang="ts">
import type { Track } from '@purpleume/rtc';

const props = defineProps<{ track: Track }>();
const element = useTemplateRef<HTMLVideoElement & HTMLAudioElement>('element');

// attach() plays the track in the element; detach() before it goes away. For
// video that moderation flagged, the SDK blurs the element or shows black.
watch(
  [() => props.track, element],
  ([track, el], _old, onCleanup) => {
    if (!el) return;
    track.attach(el);
    onCleanup(() => track.detach(el));
  },
  { immediate: true },
);
</script>

<template>
  <video v-if="track.kind === 'video'" ref="element" class="dc-video" playsinline muted />
  <audio v-else ref="element" />
</template>
