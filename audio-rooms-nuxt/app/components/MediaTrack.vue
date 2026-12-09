<script setup lang="ts">
import type { Track } from '@purpleume/rtc';

const props = defineProps<{ track: Track }>();
const element = useTemplateRef<HTMLAudioElement>('element');

// attach() plays the track in the element; detach() before it goes away.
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
  <audio ref="element" />
</template>
