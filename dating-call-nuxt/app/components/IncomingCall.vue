<script setup lang="ts">
// "Alex is calling you": Accept or Decline.
defineProps<{
  /** The caller's name, as your app shows it. */
  callerName: string;
  /** A picture of the caller, if your app has one. */
  photoUrl?: string;
}>();
defineEmits<{ accept: []; decline: [] }>();
</script>

<template>
  <section class="dc-ringing" role="alertdialog" :aria-label="`Video call from ${callerName}`">
    <CallAvatar :name="callerName" :photo-url="photoUrl" />
    <p class="dc-title">{{ callerName }}</p>
    <p>is calling you</p>
    <div class="dc-controls">
      <button type="button" class="dc-hang-up" @click="$emit('decline')">Decline</button>
      <button type="button" class="dc-accept" @click="$emit('accept')">Accept</button>
    </div>
    <p class="dc-small">Video is checked automatically, and you can report the call at any time.</p>
  </section>
</template>

<style src="./call.css"></style>
