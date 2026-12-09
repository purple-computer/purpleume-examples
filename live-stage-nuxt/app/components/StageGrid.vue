<script setup lang="ts">
// The video tiles of everyone on stage, shared by the viewer's page and the
// host's page.
import type { Room } from '@purpleume/rtc';

import { moderationPaused, onStage } from '~/composables/stage-view';

const props = defineProps<{ room: Room; version: number; empty: string }>();

const view = computed(() => {
  void props.version;
  return { people: onStage(props.room), paused: moderationPaused(props.room) };
});
</script>

<template>
  <p v-if="view.people.length === 0" class="empty">{{ empty }}</p>
  <template v-else>
    <p v-if="view.paused" role="status" class="paused">Moderation is paused, so video on this stage is not being checked right now.</p>
    <div class="stage" :class="`stage-${Math.min(view.people.length, 4)}`">
      <StageTile v-for="p in view.people" :key="p.sid" :room="room" :participant="p" :version="version" />
    </div>
  </template>
</template>
