<script setup lang="ts">
import type { Person } from '~/composables/useAudioRoom';

// `version` changes whenever the room has something new to show: the
// participant object itself changes in place.
const props = defineProps<{ person: Person; host: boolean; speaking: boolean; version: number }>();

const view = computed(() => {
  void props.version;
  const mic = props.person.getPublication('microphone');
  return {
    name: props.person.name ?? props.person.identity,
    // You do not hear yourself.
    audio: !props.person.isLocal && mic && 'track' in mic ? mic.track : undefined,
    muted: !mic || mic.muted,
  };
});
</script>

<template>
  <li class="speaker" :class="{ speaking }" :data-identity="person.identity" :data-speaking="speaking ? '' : undefined">
    <span class="avatar" aria-hidden="true">{{ view.name.slice(0, 1).toUpperCase() }}</span>
    <span class="name">{{ view.name }}{{ person.isLocal ? ' (you)' : '' }}</span>
    <span class="tag">{{ host ? 'Host' : 'Speaker' }}{{ view.muted ? ' - muted' : '' }}</span>
    <MediaTrack v-if="view.audio" :track="view.audio" />
    <slot />
  </li>
</template>
